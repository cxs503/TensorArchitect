#!/usr/bin/env node
/** WP-002 local browser acceptance. Only public synthetic IndexedDB fixtures are used.
 * Environment: PLAYWRIGHT_MODULE, CHROMIUM_MODULE, CHROMIUM_EXECUTABLE_PATH,
 * PROJECT_MODELS_BASE_URL (loopback only), PROJECT_MODELS_REPORT, PROJECT_MODELS_ROOT.
 * Without BASE_URL this script starts and closes its own read-only static server.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';

const root=path.resolve(process.env.PROJECT_MODELS_ROOT??fileURLToPath(new URL('..',import.meta.url)));
const dist=path.join(root,'dist');
const reportPath=path.resolve(process.env.PROJECT_MODELS_REPORT??path.join(root,'docs/work-packages/WP-002/model-workspace-browser.json'));
const firstFailurePath=/\.json$/.test(reportPath)?reportPath.replace(/\.json$/,'.initial-failure.json'):reportPath+'.initial-failure.json';
const moduleURL=value=>value.startsWith('/')?pathToFileURL(value).href:value;
const hash=value=>createHash('sha256').update(value).digest('hex');
const sourceFiles=['scripts/validate-project-models.mjs','dist/bim-ui.js','dist/building-ui.js','dist/construction-ui.js','dist/bim.html','dist/building.html','dist/construction.html','dist/project-shell.js','dist/core/project/browser-context.js','dist/core/platform-project.js','dist/core/project/platform-storage.js','dist/core/building-library.js'];
const sourceHashes=()=>Object.fromEntries(sourceFiles.map(name=>[name,hash(fs.readFileSync(path.join(root,name)))]));
const report={format:'tensorarchitect-model-workspace-browser-validation',workPackage:'WP-002',scenarioIds:['SCN-001','SCN-007','SCN-010'],startedAt:new Date().toISOString(),scope:'Real local Chromium UI; public synthetic models, engineering inputs and legacy workspaces; no cloud or professional-engineering verification',sourceBefore:sourceHashes(),checks:[],pageErrors:[],dialogs:[],blockedExternalRequests:[],apiRequests:[],mutationRequests:[],productionCloudWrites:0,professionalVerification:false};
let server,browser,context,page,baseURL,failed=false;
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2','.wasm':'application/wasm'};
async function check(id,title,fn){
  const start=Date.now();
  try{const details=await fn();report.checks.push({id,title,status:'passed',durationMs:Date.now()-start,...(details??{})});console.log(JSON.stringify({id,status:'passed'}));}
  catch(error){report.checks.push({id,title,status:'failed',durationMs:Date.now()-start,error:error.stack??String(error)});throw error;}
}
const url=(pageName,projectId,documentId)=>new URL(pageName+'?'+new URLSearchParams({...(projectId?{platformProject:projectId}:{}),...(documentId?{project:documentId}:{})}),baseURL).href;
const contextFromURL=()=>{const u=new URL(page.url());return {path:u.pathname,projectId:u.searchParams.get('platformProject'),documentId:u.searchParams.get('project')};};
async function ready(kind){
  const main=kind==='building'?'workspace-main':'main';
  await page.waitForFunction(id=>document.getElementById(id)&&!document.getElementById(id).inert,main);
  if(kind==='bim')await page.waitForFunction(()=>document.querySelectorAll('[data-select-object]').length>0&&document.getElementById('project-name').value.length>0);
  if(kind==='building')await page.waitForFunction(()=>document.getElementById('building-project-name').value.length>0&&document.getElementById('object-form').elements.length>0);
  if(kind==='construction')await page.waitForFunction(()=>document.getElementById('autosave-status').textContent.includes('已保存于本机当前项目'));
}
async function enter(kind,projectId,documentId){
  const destination=url(kind+'.html',projectId,documentId);
  // Fixture entry changes the URL directly; let the application's own guard finish
  // any preceding draft transaction first, just as its visible navigation does.
  await page.evaluate(async href=>{const {prepareProjectNavigation}=await import('/core/project/browser-context.js');await prepareProjectNavigation(href);},destination);
  await page.goto(destination,{waitUntil:'domcontentloaded'});await ready(kind);
}
async function modelRecord(documentId){return page.evaluate(async id=>{const {openBuildingLibrary}=await import('/core/building-library.js');const library=await openBuildingLibrary();try{return await library.get(id);}finally{library.close();}},documentId);}
async function workspaceRecord(projectId){return page.evaluate(async id=>{const {openPlatformProjectLibrary}=await import('/core/platform-project.js');const library=await openPlatformProjectLibrary();try{return await library.getWorkspace(id,'construction');}finally{library.close();}},projectId);}
async function counts(){return page.evaluate(async()=>{const {openBuildingLibrary}=await import('/core/building-library.js'),{openPlatformProjectLibrary}=await import('/core/platform-project.js');const building=await openBuildingLibrary(),platform=await openPlatformProjectLibrary();try{return {models:(await building.list()).length,projects:(await platform.list()).length};}finally{building.close();platform.close();}});}
async function savedModelName(name){await page.waitForFunction(value=>document.getElementById('project-name').value===value&&document.getElementById('save-status').textContent.includes('已保存到本机'),name);}

try{
  if(process.env.PROJECT_MODELS_BASE_URL){
    const candidate=new URL(process.env.PROJECT_MODELS_BASE_URL);
    if(!['localhost','127.0.0.1','[::1]'].includes(candidate.hostname))throw new Error('Only a loopback static application is allowed.');
    baseURL=candidate.href;
  }else{
    server=http.createServer((request,response)=>{
      if(!['GET','HEAD'].includes(request.method)){response.writeHead(405).end('Read-only validation server');return;}
      let pathname;try{pathname=decodeURIComponent(new URL(request.url,'http://localhost').pathname);}catch{response.writeHead(400).end();return;}
      if(pathname==='/__project-model-fixture__.html'){response.setHeader('Content-Type','text/html');response.end('<!doctype html><title>Public synthetic project fixture</title><main>Local fixture setup</main>');return;}
      const file=path.resolve(dist,'.'+(pathname==='/'?'/index.html':pathname));
      if(!file.startsWith(dist+path.sep)){response.writeHead(403).end();return;}
      try{const stat=fs.statSync(file);if(!stat.isFile())throw new Error('Not a file');response.setHeader('Content-Type',mime[path.extname(file)]??'application/octet-stream');response.setHeader('Cache-Control','no-store');response.end(request.method==='HEAD'?undefined:fs.readFileSync(file));}catch{response.writeHead(404).end('Not found');}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));baseURL='http://127.0.0.1:'+server.address().port+'/';
  }
  const {chromium}=await import(moduleURL(process.env.PLAYWRIGHT_MODULE??'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  const launch={headless:true};
  if(process.env.CHROMIUM_EXECUTABLE_PATH)launch.executablePath=process.env.CHROMIUM_EXECUTABLE_PATH;
  else{const {default:runtime}=await import(moduleURL(process.env.CHROMIUM_MODULE??'/tmp/tensorarchitect-browser/node_modules/@sparticuz/chromium/build/index.js'));launch.executablePath=await runtime.executablePath();launch.args=runtime.args;}
  browser=await chromium.launch(launch);report.browserVersion=browser.version();report.baseURL=baseURL;
  // The app does not register a service worker. A fresh context and local-only
  // request routing avoid Playwright's block-service-worker injection into the
  // deliberately opaque sandbox used by the drawing preview iframe.
  context=await browser.newContext({viewport:{width:1480,height:1100},acceptDownloads:true});
  await context.route('**/*',async route=>{
    const request=route.request(),target=new URL(request.url());
    if(target.origin!==new URL(baseURL).origin){report.blockedExternalRequests.push({url:request.url(),method:request.method()});await route.abort();return;}
    if(!['GET','HEAD'].includes(request.method())){report.mutationRequests.push({path:target.pathname,method:request.method()});await route.fulfill({status:405,contentType:'application/json',body:JSON.stringify({error:{message:'No network mutations in local acceptance'}})});return;}
    if(target.pathname.startsWith('/api/')){report.apiRequests.push({path:target.pathname,method:request.method()});await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({configured:false,available:false,projects:[],tools:[],modules:[],message:'Local browser fixture: external providers and cloud persistence are disabled.'})});return;}
    if(target.pathname==='/__project-model-fixture__.html'){await route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><title>Public synthetic fixture</title><main>Local fixture setup</main>'});return;}
    await route.continue();
  });
  page=await context.newPage();page.setDefaultTimeout(15000);page.setDefaultNavigationTimeout(25000);
  page.on('pageerror',error=>report.pageErrors.push({url:page.url(),message:error.message}));
  page.on('dialog',async dialog=>{report.dialogs.push({url:page.url(),type:dialog.type(),message:dialog.message()});await dialog.dismiss();});
  await page.goto(new URL('__project-model-fixture__.html',baseURL).href);
  const fixture=await page.evaluate(async()=>{
    const {openBuildingLibrary}=await import('/core/building-library.js'),{openPlatformProjectLibrary}=await import('/core/platform-project.js'),{createBimDemoProject}=await import('/core/bim-model.js');
    const {createConstructionWorkspace,attachConstructionProject,openConstructionWorkspaceStore}=await import('/core/construction-session.js'),{createConstructionContext}=await import('/core/construction-workflow.js');
    const building=await openBuildingLibrary(),platform=await openPlatformProjectLibrary(),legacy=await openConstructionWorkspaceStore();
    try{
      const make=async marker=>{const model=createBimDemoProject();model.name=marker==='A'||marker==='B'?'WP-002 同名合成模型':'WP-002 多模型 '+marker;model.brief.location='PUBLIC-SYNTHETIC-'+marker;return building.create(model);};
      const a=await make('A'),b=await make('B'),c=await make('C'),d=await make('D');
      const pa=await platform.ensureProjectForAlias({kind:'building',id:a.id,scope:'local'},{name:'WP-002 同名工程'}),pb=await platform.ensureProjectForAlias({kind:'building',id:b.id,scope:'local'},{name:'WP-002 同名工程'});
      const empty=await platform.create({name:'WP-002 空工程'});let multi=await platform.ensureProjectForAlias({kind:'building',id:c.id,scope:'local'},{name:'WP-002 明确选第二模型'});multi=await platform.linkAlias(multi.id,{kind:'building',id:d.id,scope:'local'},{expectedRevision:multi.revision});
      const old=[];
      for(const [marker,record,rate]of [['A',a,321],['B',b,456.75]]){
        let state=attachConstructionProject(createConstructionWorkspace({id:'public-construction-'+marker}),record.project,{origin:'project',libraryDocumentId:record.id});
        state.source={kind:'project',name:'公开合成原文-'+marker+'.json',text:'PUBLIC SYNTHETIC SOURCE '+marker+'\r\n'};state.geometry.name=record.project.name;
        state.context=createConstructionContext(record.project,{requiredDisciplines:['architecture'],budget:{currency:'CNY',scope:'合成墙体范围 '+marker,scopeDeclaredComplete:false,items:[{id:'fixture-cost-'+marker,name:'合成墙体费用 '+marker,discipline:'architecture',objectIds:[],unit:'m³',quantitySource:'manual',quantity:12,unitRate:rate,currency:'CNY',kind:'material',factor:1,priceSource:'公开合成报价示例，不用于真实工程',priceDate:'2026-12-09',measurementBasis:'合成测试计量'}]}});
        state.drafts={context:{location:'公开合成场地 '+marker,use:'验证示例',notes:'旧工程说明 '+marker,standards:'',decisions:'',conditions:{},standardDetails:{},decisionDetails:{}}};
        old.push(await legacy.save(state));
      }
      localStorage.setItem('tensorarchitect-building-active-document-v1',b.id);localStorage.setItem('tensorarchitect-construction-active-workspace-v1',old[0].id);
      return {a:a.id,b:b.id,c:c.id,d:d.id,pa:pa.id,pb:pb.id,empty:empty.id,multi:multi.id,legacyA:old[0],legacyB:old[1],originalModels:{a:a.project,b:b.project}};
    }finally{building.close();platform.close();legacy.close();}
  });
  report.fixtures={publicSynthetic:true,projectIds:[fixture.pa,fixture.pb,fixture.empty,fixture.multi],modelIds:[fixture.a,fixture.b,fixture.c,fixture.d],legacyWorkspaceIds:[fixture.legacyA.id,fixture.legacyB.id]};

  await check('model-connection','Empty canonical project shows explicit model choices without an automatic sample',async()=>{
    const before=await counts();await page.goto(url('bim.html',fixture.empty));await page.locator('#project-model-template').waitFor({state:'visible'});
    assert.equal(await page.locator('#main').evaluate(node=>node.inert),true);assert.deepEqual(await counts(),before);
    const text=await page.locator('#project-model-connection').textContent();assert.match(text,/关联所选模型|本机已有模型/);assert.match(text,/合成/);
    await page.evaluate(()=>window.__oldDocument='empty-model');await page.locator('#project-model-template').click();
    await page.waitForURL(value=>value.searchParams.get('platformProject')===fixture.empty&&!!value.searchParams.get('project'));await ready('bim');
    assert.equal(await page.evaluate(()=>window.__oldDocument),undefined);assert.equal((await counts()).models,before.models+1);
    return {projectId:fixture.empty,documentId:contextFromURL().documentId,explicitTemplateClick:true};
  });
  await check('building-drafts','Building preserves invalid unapplied fields and design feedback across BIM navigation and refresh',async()=>{
    await enter('building',fixture.pa,fixture.a);
    await page.locator('[data-page="alternatives"]').click();await page.locator('#design-feedback').fill('WP-002 未应用方案意见，跨入口逐字保留。');await page.locator('[data-page="model"]').click();
    const width=await page.locator('#object-form [name="width"]').inputValue();await page.locator('#object-form [name="width"]').fill('');
    await page.locator('.project-view-menu summary').click();await page.locator('.project-tools-nav a').filter({hasText:'BIM 模型'}).click();await page.waitForURL(/\/bim\.html/);await ready('bim');
    assert.deepEqual(contextFromURL(),{path:'/bim.html',projectId:fixture.pa,documentId:fixture.a});
    await page.locator('.project-view-menu summary').click();await page.locator('.project-tools-nav a[href*="building.html"]').click();await page.waitForURL(/\/building\.html/);await ready('building');
    assert.equal(await page.locator('#object-form [name="width"]').inputValue(),'');assert.equal(await page.locator('#design-feedback').inputValue(),'WP-002 未应用方案意见，跨入口逐字保留。');
    await page.reload();await ready('building');assert.equal(await page.locator('#object-form [name="width"]').inputValue(),'');
    await page.locator('#object-form [name="width"]').fill(width);await page.locator('#object-form button[type="submit"]').click();
    await page.waitForFunction(()=>document.getElementById('object-form').dataset.dirty!=='true'&&document.getElementById('autosave-status').textContent.includes('已保存到本机'));
    return {projectId:fixture.pa,documentId:fixture.a,invalidFieldPreserved:true,feedbackPreserved:true,refreshRecovered:true};
  });
  await check('bim-unapplied-guard','BIM blocks cross-workspace navigation until the property form is explicitly applied',async()=>{
    await enter('bim',fixture.pa,fixture.a);const prior=page.url(),name='WP-002 待应用的 BIM 构件名称';
    await page.locator('#object-form [name="name"]').fill(name);await page.locator('.project-view-menu summary').click();await page.locator('.project-tools-nav a[href*="building.html"]').click();
    await page.waitForFunction(()=>!document.getElementById('platform-project-error').hidden&&document.getElementById('platform-project-error').textContent.includes('未应用'));
    assert.equal(page.url(),prior);assert.equal(await page.locator('#object-form [name="name"]').inputValue(),name);
    await page.locator('#object-form button[type="submit"]').click();await page.waitForFunction(()=>document.getElementById('object-form').dataset.dirty!=='true'&&document.getElementById('save-status').textContent.includes('已保存到本机'));
    await page.locator('.project-view-menu summary').click();await page.locator('.project-tools-nav a[href*="building.html"]').click();await page.waitForURL(/\/building\.html/);await ready('building');assert.equal(contextFromURL().documentId,fixture.a);
    return {projectId:fixture.pa,documentId:fixture.a,blockedUntilApplied:true};
  });
  await check('construction-round-trip','Construction restores exact legacy model context, retains costs and drafts, and returns from BIM on the same document',async()=>{
    await enter('construction',fixture.pb,fixture.b);await page.locator('[data-tab="engineering"]').click();
    assert.equal(await page.locator('#project-conditions').inputValue(),'旧工程说明 B');assert.equal(await page.locator('[data-cost-id="fixture-cost-B"] [name="unitRate"]').inputValue(),'456.75');
    const note='WP-002 现场条件及待确认说明，BIM 往返保持。';await page.locator('#project-conditions').fill(note);await page.locator('#budget-limit').fill('500000');await page.locator('[data-cost-id="fixture-cost-B"] [name="unitRate"]').fill('789.5');
    await page.waitForFunction(async({id,note})=>{const {openPlatformProjectLibrary}=await import('/core/platform-project.js');const library=await openPlatformProjectLibrary();try{const snapshot=await library.getWorkspace(id,'construction');return snapshot?.payload.drafts.context.notes===note&&snapshot.payload.drafts.costs?.['fixture-cost-B']?.unitRate==='789.5';}finally{library.close();}},{id:fixture.pb,note});
    await ready('construction');await page.reload();await ready('construction');await page.locator('[data-tab="engineering"]').click();assert.equal(await page.locator('#project-conditions').inputValue(),note);assert.equal(await page.locator('[data-cost-id="fixture-cost-B"] [name="unitRate"]').inputValue(),'789.5');
    const before=await counts();await page.locator('#continue-bim').click();await page.waitForURL(/\/bim\.html/);await ready('bim');assert.deepEqual(contextFromURL(),{path:'/bim.html',projectId:fixture.pb,documentId:fixture.b});assert.deepEqual(await counts(),before);
    const name='WP-002 BIM 回流后的合成模型';await page.locator('#project-name').fill(name);await page.locator('#project-name').press('Tab');await savedModelName(name);
    await page.locator('.project-view-menu summary').click();await page.locator('.project-tools-nav a[href*="construction.html"]').click();await page.waitForURL(/\/construction\.html/);await ready('construction');await page.locator('[data-tab="engineering"]').click();
    assert.deepEqual(contextFromURL(),{path:'/construction.html',projectId:fixture.pb,documentId:fixture.b});assert.equal(await page.locator('#project-conditions').inputValue(),note);assert.equal(await page.locator('[data-cost-id="fixture-cost-B"] [name="unitRate"]').inputValue(),'789.5');
    const snapshot=await workspaceRecord(fixture.pb),model=await modelRecord(fixture.b);assert.equal(snapshot.payload.project.name,name);assert.equal(snapshot.payload.context.budget.items[0].unitRate,789.5);assert.equal(snapshot.source.model.revision,model.revision);
    const original=await page.evaluate(async id=>{const {openConstructionWorkspaceStore}=await import('/core/construction-session.js');const store=await openConstructionWorkspaceStore();try{return await store.get(id);}finally{store.close();}},fixture.legacyB.id);assert.deepEqual(original,fixture.legacyB);
    return {projectId:fixture.pb,documentId:fixture.b,workspaceRevision:snapshot.revision,modelRevision:model.revision,unitRate:789.5,legacyOriginalUnchanged:true};
  });
  await check('explicit-multiple-models','A project with multiple models retains the explicit selected document through building and construction',async()=>{
    await enter('bim',fixture.multi,fixture.d);assert.equal(await page.locator('#project-name').inputValue(),'WP-002 多模型 D');assert.equal(new URL(await page.locator('#building-link').getAttribute('href'),baseURL).searchParams.get('project'),fixture.d);
    await page.locator('.project-view-menu summary').click();await page.locator('.project-tools-nav a[href*="building.html"]').click();await page.waitForURL(/\/building\.html/);await ready('building');assert.equal(contextFromURL().documentId,fixture.d);assert.equal(await page.locator('#building-project-name').inputValue(),'WP-002 多模型 D');
    await page.locator('.project-view-menu summary').click();await page.locator('.project-tools-nav a').filter({hasText:'草图与出图'}).click();await page.waitForURL(/\/construction\.html/);await ready('construction');assert.equal(contextFromURL().documentId,fixture.d);
    await page.locator('[data-tab="engineering"]').click();await page.locator('#continue-bim').click();await page.waitForURL(/\/bim\.html/);await ready('bim');assert.equal(contextFromURL().documentId,fixture.d);
    return {projectId:fixture.multi,selectedDocumentId:fixture.d,otherDocumentId:fixture.c};
  });
  await check('independent-model-actions','BIM new and fork plus building new and duplicate create independent project identities with full-page navigation',async()=>{
    const identities=[];
    for(const [kind,action]of [['bim','new-project'],['bim','fork-project'],['building','new-project'],['building','duplicate-project']]){
      await enter(kind,fixture.pb,fixture.b);if(action==='fork-project')await page.locator('#open-library').click();
      await page.evaluate(()=>window.__oldDocument='independent-action');await page.locator('#'+action).click();
      await page.waitForURL(value=>value.pathname==='/'+kind+'.html'&&value.searchParams.get('platformProject')!==fixture.pb&&!!value.searchParams.get('platformProject'));await ready(kind);
      const current=contextFromURL();assert.notEqual(current.documentId,fixture.b);assert.equal(await page.evaluate(()=>window.__oldDocument),undefined);identities.push({kind,action,...current});
    }
    assert.equal(new Set(identities.map(row=>row.projectId)).size,4);assert.equal(new Set(identities.map(row=>row.documentId)).size,4);
    assert.equal((await modelRecord(fixture.b)).project.name,'WP-002 BIM 回流后的合成模型');return {identities,originalDocumentPreserved:true};
  });
  await check('type-template-launch','Reviewed type-template launch saves the prior model and raw draft, opens an independent document, and restores prior context on return',async()=>{
    await enter('building',fixture.pa,fixture.a);await page.locator('[data-page="alternatives"]').click();
    const priorBrief='WP-002 只属于原项目的待执行指令。',priorFeedback='WP-002 原项目未发送意见保留。';
    await page.locator('#design-brief').fill(priorBrief);await page.locator('#design-feedback').fill(priorFeedback);
    const incoming=await page.evaluate(async modelId=>{
      const {createProjectForType,resolveBuildingProfile}=await import('/core/building-types.js'),{BUILDING_LAUNCH_KEY}=await import('/core/building-launch.js'),{openBuildingLibrary}=await import('/core/building-library.js');
      const library=await openBuildingLibrary();let current;try{current=await library.get(modelId);}finally{library.close();}
      const model=createProjectForType(resolveBuildingProfile({typeId:'education.primary'}));model.id=current.project.id;model.name='WP-002 公开合成小学类型草案';model.brief.intent='公开合成小学教学与活动需求。';
      sessionStorage.setItem(BUILDING_LAUNCH_KEY,JSON.stringify({schemaVersion:1,createdAt:new Date().toISOString(),source:{kind:'type-template',id:'education.primary',label:'公开合成小学类型草案'},project:model}));return model;
    },fixture.a);
    const launchURL=url('building.html',fixture.pa,fixture.a)+'&launch=1';await page.evaluate(async href=>{const {prepareProjectNavigation}=await import('/core/project/browser-context.js');await prepareProjectNavigation(href);},launchURL);
    await page.goto(launchURL);await ready('building');await page.locator('#launch-review').waitFor({state:'visible'});
    const renamed='WP-002 原项目离开前已保存名称';await page.locator('#building-project-name').fill(renamed);await page.evaluate(()=>window.__oldDocument='type-launch');await page.locator('#launch-accept').click();
    await page.waitForURL(value=>value.pathname==='/building.html'&&value.searchParams.get('platformProject')!==fixture.pa&&value.searchParams.get('page')==='brief');await ready('building');
    const destination=contextFromURL();assert.notEqual(destination.documentId,fixture.a);assert.equal(await page.evaluate(()=>window.__oldDocument),undefined);assert.equal(new URL(page.url()).searchParams.has('launch'),false);
    assert.equal(await page.locator('#building-project-name').inputValue(),incoming.name);assert.equal(await page.locator('#design-brief').inputValue(),incoming.brief.intent);assert.equal(await page.locator('#design-feedback').inputValue(),'');assert.equal(await page.locator('#undo-project').isDisabled(),true);
    assert.deepEqual((await modelRecord(destination.documentId)).project,incoming);assert.equal((await modelRecord(fixture.a)).project.name,renamed);
    const preserved=await page.evaluate(async id=>{const {openBuildingLibrary}=await import('/core/building-library.js'),{BUILDING_LAUNCH_KEY}=await import('/core/building-launch.js');const library=await openBuildingLibrary();try{const tab=sessionStorage.getItem('tensorarchitect-building-tab-v1'),draft=await library.getDraft(id,tab),backups=(await library.listBackups()).filter(row=>row.source===id&&row.reason==='载入类型草案前保留当前项目');return {draft,pending:sessionStorage.getItem(BUILDING_LAUNCH_KEY),backups:await Promise.all(backups.map(row=>library.getBackup(row.id)))};}finally{library.close();}},fixture.a);
    assert.equal(preserved.pending,null);assert.equal(preserved.draft.designBrief,priorBrief);assert.equal(preserved.draft.designFeedback,priorFeedback);assert.ok(preserved.backups.some(backup=>JSON.parse(backup.raw).name===renamed));
    await enter('building',fixture.pa,fixture.a);assert.equal(await page.locator('#design-brief').inputValue(),priorBrief);assert.equal(await page.locator('#design-feedback').inputValue(),priorFeedback);
    return {originalProjectId:fixture.pa,originalDocumentId:fixture.a,newProjectId:destination.projectId,newDocumentId:destination.documentId,sourceInternalIdCollisionPreserved:true,priorDraftAndBackupPreserved:true};
  });
  await check('explicit-invalid-context','Missing, foreign and ambiguous model URLs stop before active-workspace editing',async()=>{
    const before=await counts();
    for(const target of [url('bim.html',fixture.pa,fixture.b),url('building.html',fixture.pa,'missing-model'),url('bim.html',fixture.multi)]){
      await page.goto(target);await page.waitForFunction(()=>['error-banner','project-error'].some(id=>{const node=document.getElementById(id);return node&&!node.hidden&&node.textContent.length>0;}));
      assert.equal(await page.locator('main').evaluate(node=>node.inert),true);
    }
    assert.deepEqual(await counts(),before);return {tested:3,noFallbackModelCreated:true};
  });
  await check('network-and-runtime','No cloud mutations, external requests, uncaught page errors or lost-input navigation prompts',async()=>{
    assert.deepEqual(report.mutationRequests,[]);assert.deepEqual(report.blockedExternalRequests,[]);assert.deepEqual(report.pageErrors,[]);assert.deepEqual(report.dialogs,[]);
    report.sourceAfter=sourceHashes();assert.deepEqual(report.sourceAfter,report.sourceBefore);return {productionCloudWrites:0,apiStatusFixturesOnly:true};
  });
  report.status='passed';
}catch(error){
  failed=true;report.status='failed';report.failure=error.stack??String(error);
  if(page)try{report.failurePage=await page.evaluate(()=>({url:location.href,title:document.title,visibleErrors:[...document.querySelectorAll('[role="alert"]')].filter(node=>!node.hidden).map(node=>node.textContent),mainInert:document.querySelector('main')?.inert,bodyExcerpt:document.body.innerText.slice(0,5000)}));}catch{}
}finally{
  report.finishedAt=new Date().toISOString();report.sourceAfter??=sourceHashes();fs.mkdirSync(path.dirname(reportPath),{recursive:true});
  if(failed&&!fs.existsSync(firstFailurePath))fs.writeFileSync(firstFailurePath,JSON.stringify(report,null,2)+'\n');
  fs.writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');
  await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));
  console.log(JSON.stringify({status:report.status,checks:report.checks.length,report:reportPath,initialFailurePreserved:fs.existsSync(firstFailurePath)}));
  if(failed)process.exitCode=1;
}
