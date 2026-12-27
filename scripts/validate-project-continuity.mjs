/** Reproducible local browser acceptance. Public synthetic fixtures, no remote writes. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const root=path.resolve(import.meta.dirname,'..'),args=process.argv.slice(2);
const option=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
const output=path.resolve(option('--output','artifacts/project-continuity-browser.json'));
const entry=process.env.ARCHITECT_PLAYWRIGHT_ENTRY??process.env.NATIVE_PLAYWRIGHT_ENTRY;
if(!entry)throw new Error('Set ARCHITECT_PLAYWRIGHT_ENTRY to the Playwright entry.');
const {chromium}=await import(pathToFileURL(entry).href);
const launch={headless:true,args:['--no-sandbox'],...(process.env.ARCHITECT_CHROMIUM_PATH?{executablePath:process.env.ARCHITECT_CHROMIUM_PATH}:{})};
if(process.env.ARCHITECT_CHROMIUM_MODULE){const module=(await import(pathToFileURL(process.env.ARCHITECT_CHROMIUM_MODULE).href)).default;launch.executablePath=await module.executablePath();launch.args=module.args;}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const report={format:'tensorarchitect-project-continuity-browser',schemaVersion:1,startedAt:new Date().toISOString(),scope:'Local HTTP server, real Chromium and IndexedDB, synthetic project and source text. API availability is stubbed as unconfigured; no backend acceptance claim.',engineeringApproved:false,productionWrites:false,checks:[],pageErrors:[],mutations:[]};
const check=(name,details={})=>{report.checks.push({name,status:'passed',...details});console.log('PASS '+name);};
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg','.txt':'text/plain'};
const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(!['GET','HEAD'].includes(req.method)){report.mutations.push({method:req.method,path:pathname});res.writeHead(405);res.end();return;}
  if(pathname.startsWith('/api/')){
    let data={available:false,configured:false,message:'Local acceptance: remote service unconfigured.'};
    if(pathname==='/api/agent/tasks')data={tasks:[]};
    if(pathname==='/api/agent/modules')data={tools:[],modules:[]};
    if(pathname==='/api/agent/status')data={configured:false,publicAccess:true,reasons:[]};
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));return;
  }
  const file=path.resolve(root,'dist','.'+decodeURIComponent(pathname==='/'?'/index.html':pathname));
  if(!file.startsWith(path.join(root,'dist')+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]??'application/octet-stream','Cache-Control':'no-store'});res.end(fs.readFileSync(file));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
let browser,context,page;
const pendingRequests=new Map();
const contextId=()=>new URL(page.url()).searchParams.get('platformProject');
const snapshot=async(kind,projectId=contextId())=>page.evaluate(async({kind,projectId})=>{const {openPlatformProjectLibrary}=await import('/core/platform-project.js');const lib=await openPlatformProjectLibrary();try{return await lib.getWorkspace(projectId,kind);}finally{lib.close();}},{kind,projectId});
const go=async(route,id=contextId())=>{await page.goto(origin+'/'+route+(route.includes('?')?'&':'?')+'platformProject='+encodeURIComponent(id),{waitUntil:'networkidle'});};
// A navigation is complete when the target document and its shared project shell
// are ready. Each caller then checks the actual workspace state it needs. Global
// network idleness is not a workspace readiness signal and can remain unsettled
// after requests from the document being left have been interrupted.
const clickArea=async area=>{
  const link=page.locator('[data-project-area="'+area+'"]'),target=new URL(await link.getAttribute('href'),page.url());
  await Promise.all([page.waitForURL(url=>url.pathname===target.pathname&&url.hash===target.hash,{waitUntil:'domcontentloaded'}),link.click()]);
  await page.waitForFunction(()=>{
    const context=document.getElementById('platform-project-context');
    return context&&!context.textContent.includes('正在读取')&&document.querySelectorAll('.project-area-nav a').length===6;
  });
};
try{
  browser=await chromium.launch(launch);report.browser=await browser.version();
  context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true,serviceWorkers:'block'});context.setDefaultTimeout(20000);context.setDefaultNavigationTimeout(30000);
  await context.route('**/*',route=>{const url=new URL(route.request().url());return url.origin===origin?route.continue():route.abort('blockedbyclient');});
  page=await context.newPage();page.on('pageerror',error=>report.pageErrors.push(error.message));page.on('dialog',dialog=>dialog.accept());
  page.on('request',request=>pendingRequests.set(request,{method:request.method(),url:request.url(),resourceType:request.resourceType()}));
  page.on('requestfinished',request=>pendingRequests.delete(request));page.on('requestfailed',request=>pendingRequests.delete(request));
  await page.goto(origin+'/',{waitUntil:'networkidle'});
  await page.waitForSelector('#platform-project-overview .project-empty');
  assert.equal(await page.locator('.project-area-nav a').count(),6);
  assert.equal(await page.locator('body>header:visible').count(),1);assert.equal(await page.locator('.home-hero').isVisible(),false);assert.equal(await page.locator('#modules').isVisible(),false);
  check('The home view is a project overview, not stacked platform landing pages');
  await page.locator('#platform-project-new').click();await page.locator('#platform-project-name').fill('公开合成 · 同名工程');
  await page.locator('#platform-project-create button[type=submit]').click();await page.waitForURL(/platformProject=/);
  const projectA=contextId();assert.ok(projectA);await page.waitForSelector('#platform-project-settings');
  check('The shared shell creates one explicit project identity and exposes six work areas',{projectId:projectA});
  await clickArea('model');await page.waitForSelector('#project-model-connection');
  const noModel=await page.evaluate(async id=>{const {openPlatformProjectLibrary}=await import('/core/platform-project.js');const l=await openPlatformProjectLibrary();try{return (await l.get(id)).aliases;}finally{l.close();}},projectA);
  assert.equal(noModel.filter(a=>a.kind==='building').length,0);assert.equal(await page.locator('body>main').isVisible(),false);
  check('A project without a model opens explicit connection choices and creates no substitute model');
  await page.locator('#project-model-template').click();await page.waitForURL(/project=/);await page.waitForFunction(()=>document.getElementById('project-name')?.value.includes('待调整模板'));
  const modelA=new URL(page.url()).searchParams.get('project');assert.equal(contextId(),projectA);assert.ok(modelA);
  check('An explicitly requested provisional template is linked to the same project',{buildingDocumentId:modelA});
  await clickArea('tasks');await page.locator('.project-view-menu summary').click();
  await Promise.all([page.waitForURL(url=>url.pathname==='/engineering.html',{waitUntil:'domcontentloaded'}),page.locator('.project-tools-nav a[href*="engineering.html"]').click()]);
  await page.waitForFunction(()=>document.getElementById('engineering-project-summary')?.textContent.includes('待调整模板'));
  assert.equal(contextId(),projectA);assert.equal(new URL(page.url()).searchParams.get('project'),modelA);
  check('BIM to engineering carries both canonical identity and the actual selected model');
  const sourceText=await page.evaluate(async()=>{
    const {loadProjectModel}=await import('/core/project/browser-context.js'),{createEngineeringWorkspace}=await import('/core/engineering-delivery.js'),{createProjectDossier}=await import('/core/project-dossier.js');
    const model=await loadProjectModel(),fixture=await(await fetch('/examples/engineering-workspace.json')).json();
    const workspace=createEngineeringWorkspace({name:'公开合成工程输入 A',project:model.project,dossier:createProjectDossier({name:'公开合成资料档案 A'})});
    workspace.design.jobs=fixture.design.jobs.map(job=>({...job,objectIds:[],spaceIds:[]}));workspace.design.numericChecks=fixture.design.numericChecks;
    return JSON.stringify(workspace,null,2)+'\n';
  });
  const unsupported={...JSON.parse(sourceText),originalUnknownField:{preserve:'原始 JSON 自定义字段'}};
  await page.locator('#engineering-file').setInputFiles({name:'unsupported-engineering.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(unsupported))});
  await page.waitForFunction(()=>document.getElementById('engineering-error')?.textContent.includes('originalUnknownField'));
  assert.match(await page.locator('#engineering-project-summary').textContent(),/待调整模板/);
  check('The original engineering importer rejects unsupported fields explicitly and keeps the current model intact');
  await page.locator('#engineering-file').setInputFiles({name:'synthetic-engineering.json',mimeType:'application/json',buffer:Buffer.from(sourceText)});
  await page.waitForFunction(()=>document.getElementById('engineering-notice')?.textContent.includes('synthetic-engineering.json'));
  await page.locator('#engineering-checks-json').evaluate(el=>el.closest('details').open=true);
  await page.locator('#engineering-checks-json').fill('[ 未完成的数值检查草稿');
  await clickArea('tasks');await page.waitForFunction(()=>document.getElementById('production-model')?.textContent.includes('待调整模板'));
  const engineering=await snapshot('engineering');assert.ok(engineering);assert.equal(engineering.payload.draft.numericChecks,'[ 未完成的数值检查草稿');assert.equal(engineering.payload.originalImport.text,sourceText);assert.equal(engineering.payload.workspace.design.numericChecks.length,4);
  check('Navigation saves unfinished engineering input and the exact original uploaded text without parsing away the draft');
  await page.locator('#production-migrate-project-engineering').click();await page.waitForSelector('#production-migration:not([hidden])');
  assert.match(await page.locator('#production-migration-summary').textContent(),/4 项旧数值检查/);
  await page.locator('#production-migration-apply').click();await page.waitForSelector('#production-migration[hidden]',{state:'attached'});
  await page.locator('#production-save').click();await page.waitForFunction(()=>document.getElementById('production-save-state')?.textContent.includes('已保存到项目'));
  let production=await snapshot('production'),imported=production.payload.workspace.engineeringImports[0],source=JSON.parse(imported.sourceText);
  assert.equal(imported.report.numericChecksCount,4);assert.equal(imported.report.dossierPresent,true);assert.equal(imported.report.numericChecksStatus,'retained-not-executed');assert.equal(imported.report.currentResultsImported,false);
  assert.equal(source.payload.originalImport.text,sourceText);assert.equal(source.payload.draft.numericChecks,engineering.payload.draft.numericChecks);assert.equal(source.projectId,projectA);
  check('Confirmed migration retains dossier, numeric checks, original input and unfinished draft, with no imported pass state',{mappedJobs:imported.report.mappedJobs.length,sourceSHA256:imported.sourceSHA256});
  const beforeTasks=production.payload.workspace.tasks.length;
  await page.locator('#production-migrate-project-engineering').click();await page.waitForSelector('#production-migration:not([hidden])');
  assert.match(await page.locator('#production-migration-summary').textContent(),/已经导入/);await page.locator('#production-migration-apply').click();await page.locator('#production-save').click();
  production=await snapshot('production');assert.equal(production.payload.workspace.tasks.length,beforeTasks);assert.equal(production.payload.workspace.engineeringImports.length,1);
  check('Repeating the same project snapshot migration adds no task and preserves the source history');
  await page.reload({waitUntil:'networkidle'});await page.waitForFunction(()=>document.getElementById('production-save-state')?.textContent.includes('项目'));
  assert.match(await page.locator('#production-migration-history').textContent(),/4 项/);assert.equal(await page.locator('#production-report').isDisabled(),true);
  check('Reload restores the same project inputs and migration records without restoring a prior approval or result');
  await page.locator('#production-migration-history').evaluate(el=>el.closest('details').open=true);
  await page.locator('[data-legacy-rollback]').click();await page.locator('#production-save').click();
  await page.waitForFunction(async id=>{const {openPlatformProjectLibrary}=await import('/core/platform-project.js');const lib=await openPlatformProjectLibrary();try{return (await lib.getWorkspace(id,'production'))?.payload.workspace.engineeringImports[0].status==='rolled-back';}finally{lib.close();}},projectA);
  production=await snapshot('production');assert.equal(production.payload.workspace.tasks.length,0);assert.equal(production.payload.workspace.engineeringImports[0].status,'rolled-back');
  assert.equal(production.payload.workspace.engineeringImports[0].sourceText,imported.sourceText);
  check('Rollback removes mapped inputs while retaining the complete migration source and history');
  await page.locator('#platform-project-new').click();await page.locator('#platform-project-name').fill('公开合成 · 同名工程');await page.locator('#platform-project-create button[type=submit]').click();
  await page.waitForURL(url=>url.searchParams.get('platformProject')&&url.searchParams.get('platformProject')!==projectA);
  const projectB=contextId();assert.notEqual(projectA,projectB);
  await clickArea('tasks');await page.waitForFunction(()=>document.getElementById('production-name')?.textContent.includes('同名工程'));
  assert.match(await page.locator('#production-model').textContent(),/尚未关联/);assert.equal(await snapshot('production'),null);assert.equal(await snapshot('engineering'),null);
  check('A second project with the same display name has separate identity and no inherited model, draft or migration',{projectId:projectB});
  await page.locator('#production-sources').evaluate(el=>el.closest('details').open=true);
  await page.locator('#production-sources').fill('[ invalid but recoverable draft');
  await clickArea('overview');const savedB=await snapshot('production',projectB);assert.ok(savedB);assert.ok(JSON.stringify(savedB.payload).includes('invalid but recoverable draft'));
  await page.locator('#platform-project-picker').selectOption(projectA);await page.waitForURL(url=>url.searchParams.get('platformProject')===projectA);
  await go('engineering.html',projectA);await page.waitForFunction(()=>document.getElementById('engineering-checks-json')?.value==='[ 未完成的数值检查草稿');
  check('Switching projects and returning restores each project’s own unfinished draft');
  await go('agent.html?id=TASK-NOT-IN-THIS-PROJECT',projectA);
  assert.match(await page.locator('#task-loading').textContent(),/任务与当前项目不匹配/);
  assert.equal(await page.locator('#task-workspace').isVisible(),false);
  check('An unrelated task URL is rejected before being displayed as part of the current project');
  const foreignTaskId='TASK-FROM-PROJECT-B';
  let requestedProject;
  await page.route('**/api/agent/tasks/'+foreignTaskId+'*',route=>{
    requestedProject=new URL(route.request().url()).searchParams.get('projectId');
    return route.fulfill({json:{task:{id:foreignTaskId,projectBasis:{projectId:projectB},title:'Foreign task title'}}});
  });
  await go('agent.html?id='+foreignTaskId,projectA);
  assert.equal(requestedProject,projectA);
  assert.match(await page.locator('#task-loading').textContent(),/任务与当前项目不匹配/);
  assert.equal(await page.locator('#task-workspace').isVisible(),false);
  assert.doesNotMatch(await page.locator('body').textContent(),/Foreign task title/);
  check('A task from another project stays hidden even when its ID matches the requested URL');
  await go('bim.html?project=FOREIGN-MODEL',projectB);
  await page.waitForFunction(()=>document.getElementById('platform-project-error')?.textContent.includes('不属于')||document.getElementById('error-banner')?.textContent.includes('不属于'));
  check('An explicit foreign model document is rejected without choosing a last active model');
  await go('index.html',projectA);await page.waitForSelector('#platform-project-settings');
  for(const width of [1440,768,390,320]){
    await page.setViewportSize({width,height:width<768?844:1000});
    const size=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));assert.ok(size.scroll<=size.width+1,JSON.stringify(size));
    const links=await page.locator('.project-area-nav a').evaluateAll(els=>els.map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height};}));
    assert.ok(links.every(r=>r.left>=0&&r.right<=width+1&&r.height>=44-.5));
    check('The project overview and six navigation targets fit '+width+'px',{viewport:width});
  }
  fs.mkdirSync(path.dirname(output),{recursive:true});await page.screenshot({path:output.replace(/\.json$/, '-mobile.png'),fullPage:true});
  await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:output.replace(/\.json$/, '-desktop.png'),fullPage:true});
  await page.goto(origin+'/index.html#agent-commission',{waitUntil:'networkidle'});await page.locator('#agent-brief').fill('公开合成：先记录这个项目目标，再进入专业设计。');
  await clickArea('tasks');const goalProject=contextId();assert.ok(goalProject);assert.notEqual(goalProject,projectA);assert.notEqual(goalProject,projectB);
  const goal=await snapshot('agent');assert.equal(goal.payload.draft.brief,'公开合成：先记录这个项目目标，再进入专业设计。');
  check('A goal entered before project creation is saved into one project and follows navigation into professional work');
  const countBefore=await page.evaluate(async()=>{const {openPlatformProjectLibrary}=await import('/core/platform-project.js');const lib=await openPlatformProjectLibrary();try{return (await lib.list()).length;}finally{lib.close();}});
  await page.goto(origin+'/engineering.html',{waitUntil:'networkidle'});await page.locator('#engineering-basis-source').fill('公开合成：首次保存与导航竞争验证');
  await page.evaluate(()=>{document.getElementById('engineering-save').click();document.querySelector('[data-project-area="tasks"]').click();});
  await page.waitForURL(url=>url.pathname==='/design-production.html'&&url.searchParams.has('platformProject'));
  const raced=await snapshot('engineering');assert.equal(raced.payload.draft.basisSource,'公开合成：首次保存与导航竞争验证');
  const countAfter=await page.evaluate(async()=>{const {openPlatformProjectLibrary}=await import('/core/platform-project.js');const lib=await openPlatformProjectLibrary();try{return (await lib.list()).length;}finally{lib.close();}});assert.equal(countAfter,countBefore+1);
  check('Concurrent first engineering save and navigation create one project and keep the complete input');
  // Actual task buttons, persisted input, changed saved BIM and stage receipt.
  const serviceProject=await page.evaluate(async()=>{
    const {createBuildingProject,normalizeBuildingProject}=await import('/core/building-project.js'),{emptyBimData}=await import('/core/bim-schema.js'),{openBuildingLibrary}=await import('/core/building-library.js'),{openPlatformProjectLibrary}=await import('/core/platform-project.js');
    const p=createBuildingProject({name:'Synthetic service revision',floorCount:1,width:30,depth:20});p.schemaVersion=2;p.bim=emptyBimData();
    for(const [id,category,start,end] of [['D','duct',[1,1,2],[5,1,2]],['P','pipe',[2,.5,2.8],[2,1.5,2.8]],['T','cabletray',[3,.5,1],[3,1.5,1]]])p.bim.elements.push({id,name:id,category,levelId:p.levels[0].id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'Synthetic browser fixture',classification:null,properties:[],geometry:{kind:'segment',section:'circle',start,end,diameter:.2,wallThickness:0}});
    const bl=await openBuildingLibrary(),pl=await openPlatformProjectLibrary();try{const doc=await bl.create(normalizeBuildingProject(p));const pr=await pl.ensureProjectForAlias({kind:'building',id:doc.id,scope:'local'},{name:p.name,stage:'S0'});return {id:pr.id,doc:doc.id};}finally{bl.close();pl.close();}
  });
  await go('design-production.html?project='+encodeURIComponent(serviceProject.doc),serviceProject.id);
  await page.waitForFunction(()=>document.getElementById('production-model')?.textContent.includes('Synthetic service revision'));
  const serviceButton=page.locator('[data-add-tool="hvac.cross-service-envelope.bim"]'),serviceTasks=page.locator('#production-tasks article');
  await serviceButton.click();await page.waitForFunction(()=>document.getElementById('production-notice')?.textContent.includes('已绑定 3 个当前管线'));
  const serviceId=await serviceTasks.first().getAttribute('data-task');await serviceButton.click();await page.waitForFunction(()=>document.getElementById('production-notice')?.textContent.includes('已绑定 3 个当前管线'));assert.equal(await serviceTasks.count(),1);
  const runServices=async()=>{await page.locator('#production-run').click();await page.waitForFunction(()=>document.getElementById('production-notice')?.textContent.includes('已执行')||!document.getElementById('production-error')?.hidden);assert.equal(await page.locator('#production-error').isVisible(),false,await page.locator('#production-error').textContent());return JSON.parse(await page.locator('#production-results .production-result').first().locator('pre').last().textContent());};
  const setAllowances=async result=>{const input=serviceTasks.first().locator('[data-task-field="input"]');await input.evaluate(el=>el.closest('details').open=true);const v=JSON.parse(await input.inputValue());v.allowances=result.result.results.analysis.objects.map(o=>({objectId:o.objectId,objectContextSHA256:o.currentObjectContextSHA256,radialAllowanceM:0,source:'Explicit synthetic allowance'}));await input.fill(JSON.stringify(v));await input.press('Tab');return v.allowances;};
  const serviceMissing=await runServices();assert.ok(serviceMissing.result.results.analysis.objects.every(o=>o.allowanceStatus==='missing'));
  const serviceAllowances=await setAllowances(serviceMissing),serviceInitial=await runServices();assert.equal(await page.locator('#production-results .production-badge').first().textContent(),'已计算');
  await page.locator('#production-save').click();await page.waitForFunction(()=>document.getElementById('production-save-state')?.textContent.includes('已保存到项目'));
  await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.getElementById('production-save-state')?.textContent.includes('已恢复本项目生产输入'));
  assert.equal(await serviceTasks.first().getAttribute('data-task'),serviceId);assert.deepEqual(JSON.parse(await serviceTasks.first().locator('[data-task-field="input"]').inputValue()).allowances,serviceAllowances);assert.equal(await page.locator('#production-export').isDisabled(),true);
  check('Current service action creates and reopens the same task, explicit conditions persist and old results are invalidated');
  const revisedService=await page.evaluate(async doc=>{const {openBuildingLibrary}=await import('/core/building-library.js');const l=await openBuildingLibrary();try{const r=await l.get(doc),p=structuredClone(r.project);p.revision++;const t=p.bim.elements.find(e=>e.id==='T');t.id='T-new';p.bim.elements.find(e=>e.id==='D').geometry.diameter=.25;const s=await l.save(doc,p,{expectedRevision:r.revision});if((await l.getRevision(doc,r.revision)).sha256!==r.sha256)throw Error('Previous BIM altered');return {sha:s.sha256,revision:s.revision};}finally{l.close();}},serviceProject.doc);
  await serviceButton.click();await page.waitForFunction(()=>document.getElementById('production-notice')?.textContent.includes('已绑定 3 个当前管线'));
  assert.equal(await serviceTasks.first().getAttribute('data-task'),serviceId);assert.equal(await serviceTasks.count(),1);
  const retiredSnapshot=await snapshot('production',serviceProject.id);assert.ok(retiredSnapshot.payload.workspace.tasks[0].objectIds.includes('T'));assert.ok(!retiredSnapshot.payload.workspace.tasks[0].objectIds.includes('T-new'));
  const serviceChanged=await runServices(),changedObjects=serviceChanged.result.results.analysis.objects;assert.equal(changedObjects.find(o=>o.objectId==='D').allowanceStatus,'stale');assert.equal(changedObjects.find(o=>o.objectId==='T-new').allowanceStatus,'missing');assert.equal(changedObjects.find(o=>o.objectId==='P').allowanceStatus,'explicit');
  await setAllowances(serviceChanged);const serviceFinal=await runServices();assert.equal(await page.locator('#production-results .production-badge').first().textContent(),'已计算');assert.notEqual(serviceFinal.resultSHA256,serviceInitial.resultSHA256);
  const [serviceDownload]=await Promise.all([page.waitForEvent('download',{timeout:60000}),page.locator('#production-export').click()]);const serviceBytes=new Uint8Array(fs.readFileSync(await serviceDownload.path()));
  const {reviewProductionDelivery}=await import(pathToFileURL(path.join(root,'dist/core/project/delivery-review.js')).href);const serviceReceipt=await reviewProductionDelivery(serviceBytes,{expectedProjectId:serviceProject.id});assert.equal(serviceReceipt.modelSHA256,revisedService.sha);assert.equal(serviceReceipt.tasks.find(t=>t.id===serviceId).resultSHA256,serviceFinal.resultSHA256);assert.equal(serviceReceipt.readyForConstruction,false);
  const oldService=await page.evaluate(async({id,revision})=>{const {openPlatformProjectLibrary}=await import('/core/platform-project.js');const l=await openPlatformProjectLibrary();try{return await l.getWorkspaceRevision(id,'production',revision);}finally{l.close();}},{id:serviceProject.id,revision:retiredSnapshot.revision});assert.deepEqual(oldService.payload,retiredSnapshot.payload);
  check('Saved model deletion and addition reconcile only the current service task, preserve old input and produce a verified stage download',{projectId:serviceProject.id,archiveSHA256:serviceReceipt.archiveSHA256});
  // Actual existing finish action must not promote old condition digests after BIM edits.
  const finishProject=await page.evaluate(async()=>{
    const {createBuildingProject,normalizeBuildingProject}=await import('/core/building-project.js'),{openBuildingLibrary}=await import('/core/building-library.js'),{openPlatformProjectLibrary}=await import('/core/platform-project.js');
    const p=createBuildingProject({name:'Synthetic finish revision',floorCount:1,width:30,depth:20});p.spaces=[{...p.spaces[0],id:'finish-room-a',name:'Synthetic selected room',x:2,y:2,width:6,depth:4}];
    const bl=await openBuildingLibrary(),pl=await openPlatformProjectLibrary();try{const doc=await bl.create(normalizeBuildingProject(p));const pr=await pl.ensureProjectForAlias({kind:'building',id:doc.id,scope:'local'},{name:p.name,stage:'S0'});return {id:pr.id,doc:doc.id};}finally{bl.close();pl.close();}
  });
  await go('design-production.html?project='+encodeURIComponent(finishProject.doc),finishProject.id);
  await page.waitForFunction(()=>document.getElementById('production-model')?.textContent.includes('Synthetic finish revision'));
  const finishButton=page.locator('[data-room-finish]'),finishTasks=page.locator('#production-tasks article');
  const openFinish=async()=>{await page.locator('#finish-room-choice').selectOption('finish-room-a');await finishButton.click();};
  await openFinish();await page.waitForFunction(()=>document.getElementById('production-notice')?.textContent.includes('已打开房间完成面任务'));
  const finishId=await finishTasks.first().getAttribute('data-task');
  const supplyFinish=async value=>{const input=finishTasks.first().locator('[data-task-field="input"]');await input.evaluate(el=>el.closest('details').open=true);const v=JSON.parse(await input.inputValue()),source='Explicit synthetic source',face=(offsetM,value)=>({offsetM,exclusions:[],measurementSource:source,elevationSource:source,finishSource:source,rate:{value,source,region:'synthetic',date:'2026-12-23'}});v.horizontalFinish.currency='CNY';v.horizontalFinish.selections=[{spaceId:'finish-room-a',floor:face(.05,value),ceiling:face(2.7,100),requiredClearHeightM:2.5,clearHeightSource:source}];await input.fill(JSON.stringify(v));await input.press('Tab');return v;};
  const finishInput=await supplyFinish(80),finishInitial=await runServices();assert.equal(finishInitial.result.results.selectedScopeTotal,4320);
  await page.locator('#production-save').click();await page.waitForFunction(()=>document.getElementById('production-save-state')?.textContent.includes('已保存到项目'));
  await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.getElementById('production-save-state')?.textContent.includes('已恢复本项目生产输入'));
  assert.equal(await finishTasks.first().getAttribute('data-task'),finishId);assert.deepEqual(JSON.parse(await finishTasks.first().locator('[data-task-field="input"]').inputValue()),finishInput);
  const revisedFinish=await page.evaluate(async doc=>{const {openBuildingLibrary}=await import('/core/building-library.js');const l=await openBuildingLibrary();try{const r=await l.get(doc),p=structuredClone(r.project);p.revision++;p.spaces[0].width++;const s=await l.save(doc,p,{expectedRevision:r.revision});if((await l.getRevision(doc,r.revision)).sha256!==r.sha256)throw Error('Previous BIM altered');return {sha:s.sha256,revision:s.revision};}finally{l.close();}},finishProject.doc);
  await openFinish();await page.waitForFunction(()=>document.getElementById('production-notice')?.textContent.includes('已保留旧版输入'));
  assert.equal(await finishTasks.count(),1);assert.equal(await finishTasks.first().getAttribute('data-task'),finishId);
  const retainedFinish=await snapshot('production',finishProject.id);assert.deepEqual(retainedFinish.payload.workspace.tasks[0].input,finishInput);
  assert.equal(JSON.parse(await finishTasks.first().locator('[data-task-field="input"]').inputValue()).horizontalFinish.selections[0].floor.offsetM,null);
  await page.locator('#production-run').click();await page.waitForFunction(()=>document.getElementById('production-notice')?.textContent.includes('已执行'));assert.equal(await page.locator('#production-results .production-badge').first().textContent(),'待补输入 / 上游阻断');
  await supplyFinish(90);const finishFinal=await runServices();assert.equal(finishFinal.result.results.selectedScopeTotal,5320);assert.notEqual(finishFinal.resultSHA256,finishInitial.resultSHA256);
  const [finishDownload]=await Promise.all([page.waitForEvent('download',{timeout:60000}),page.locator('#production-export').click()]);const finishBytes=new Uint8Array(fs.readFileSync(await finishDownload.path()));
  const finishReceipt=await reviewProductionDelivery(finishBytes,{expectedProjectId:finishProject.id});assert.equal(finishReceipt.modelSHA256,revisedFinish.sha);assert.equal(finishReceipt.tasks.find(t=>t.id===finishId).resultSHA256,finishFinal.resultSHA256);assert.equal(finishReceipt.readyForConstruction,false);
  const oldFinish=await page.evaluate(async({id,revision})=>{const {openPlatformProjectLibrary}=await import('/core/platform-project.js');const l=await openPlatformProjectLibrary();try{return await l.getWorkspaceRevision(id,'production',revision);}finally{l.close();}},{id:finishProject.id,revision:retainedFinish.revision});assert.deepEqual(oldFinish.payload,retainedFinish.payload);
  check('Saved room revision preserves prior finish conditions and waits for explicit fresh inputs before actual quantity and price delivery',{projectId:finishProject.id,archiveSHA256:finishReceipt.archiveSHA256});
  // Reuse the actual native authored terminal fixture. All storage is in this isolated browser.
  const {spawnSync}=await import('node:child_process'),{tmpdir}=await import('node:os');
  const {createDesignProduction,createProductionTask,normalizeDesignProduction,runDesignProduction,createProductionDelivery}=await import('../dist/core/design-production.js');
  const {normalizeBuildingProject,buildingProjectKey}=await import('../dist/core/building-project.js');
  const {hashJSON}=await import('../dist/core/production-data.js');
  const {MIXED_MAINTENANCE_TOOL,mixedMaintenanceRefs}=await import('../dist/core/project-tasks/mixed-maintenance-production.js');
  const {captureProductionBaseline}=await import('../dist/core/project-delivery/production-baseline.js');
  const fixtureDir=fs.mkdtempSync(path.join(tmpdir(),'maintenance-browser-'));
  try{
    const env={...process.env,AUTHORED_TERMINAL_OUT:fixtureDir};delete env.NODE_TEST_CONTEXT;
    const native=spawnSync(process.execPath,['--test','tests/mep-layout/authored-ceiling-terminal.test.mjs'],{cwd:root,encoding:'utf8',env,maxBuffer:16*1024*1024});assert.equal(native.status,0,native.stdout+native.stderr);
    for(const i of [0,1]){
      const raw=JSON.parse(fs.readFileSync(path.join(fixtureDir,'clear','input.json'),'utf8')),p=raw.project,e=p.bim.elements.find(e=>e.id==='TERMINAL-'+i),source='Explicit synthetic maintenance browser fixture';
      raw.terminals=raw.terminals.filter(t=>t.equipmentId!==e.id);p.revision++;
      const l=p.levels.find(l=>l.id===e.levelId),b=p.buildings.find(b=>b.id===l.buildingId),w=Math.min(b.width/4,.6),d=Math.min(b.depth/4,.6),z=Math.min(l.height/3,.7),size=.2+.1*i,diameter=.1+.06*i,pz=z+size+diameter/2+.12;
      p.bim.systems.push({id:'MAINT-PIPE-SYS',name:source,discipline:'plumbing',description:source});p.bim.elements.push({...structuredClone(e),id:'MAINT-PIPE',name:source,category:'pipe',systemId:'MAINT-PIPE-SYS',geometry:{kind:'segment',section:'circle',start:[.75*w,1.5*d,pz],end:[2.25*w,1.5*d,pz],diameter,wallThickness:.005}});
      const project=normalizeBuildingProject(p),ws=createDesignProduction({project}),t=createProductionTask(MIXED_MAINTENANCE_TOOL,{taskId:'maint',project}),pump=createProductionTask('plumbing.pump-input-power',{taskId:'independent',example:true});
      t.input={...raw,project:null,selection:{levelId:e.levelId,issueId:'unbound-level-equipment',objectId:e.id},zone:{id:'MAINT',minLocalM:[w,d,z],maxLocalM:[2*w,2*d,z+size],requiredClearanceM:.05,source},obstacles:[{objectId:'MAINT-PIPE',geometrySource:source,wrappingM:.02,wrappingSource:source},{objectId:'DUCT-'+i,geometrySource:source,wrappingM:0,wrappingSource:source}]};
      const pin=async()=>{const digest=await hashJSON(normalizeBuildingProject(ws.project));t.input.finishOptions.expectedProjectSHA256=digest;t.input.finishOptions.expectedRevision=ws.project.revision;for(const pair of t.input.finishOptions.pairs)for(const room of pair.rooms){room.expectedProjectSHA256=digest;room.expectedRevision=ws.project.revision;}};
      await pin();Object.assign(t,mixedMaintenanceRefs(t.input));t.basis.source=source;ws.tasks=[t,pump];
      const initial=await runDesignProduction(ws);assert.equal(initial.tasks[0].status,'calculated',JSON.stringify(initial.tasks[0].error));assert.ok(Math.abs(initial.tasks[0].result.results.report.checks.find(c=>c.kernel==='circular').evidence.capsule.marginM-.05)<1e-8);
      const workspace=normalizeDesignProduction(ws),saved=await page.evaluate(async workspace=>{
        const {openBuildingLibrary}=await import('/core/building-library.js'),{openPlatformProjectLibrary}=await import('/core/platform-project.js');
        const bl=await openBuildingLibrary(),pl=await openPlatformProjectLibrary();try{const buildingRecord=await bl.create(workspace.project),platformProject=await pl.ensureProjectForAlias({kind:'building',id:buildingRecord.id,scope:'local'},{name:workspace.project.name,stage:'S0'});const productionRecord=await pl.saveWorkspace(platformProject.id,'production',{format:'tensorarchitect-production-session',schemaVersion:1,workspace,editTexts:{},synthetic:true},{expectedRevision:0,source:{page:'design-production',format:'tensorarchitect-production-session',engineeringImports:[]}});return {platformProject,buildingRecord,productionRecord};}finally{bl.close();pl.close();}
      },workspace);
      const id=saved.platformProject.id,doc=saved.buildingRecord.id,baseline=await captureProductionBaseline({workspace,...saved,selectedBuildingId:doc});
      const delivery=await createProductionDelivery(workspace,{projectBaseline:baseline}),originalHash=hash(delivery.bytes);
      const route='design-production.html?project='+encodeURIComponent(doc);
      const inspect=async()=>{await go(route,id);await page.waitForFunction(()=>document.getElementById('production-save-state')?.textContent.includes('已恢复本项目生产输入'));await page.locator('#review-current').setInputFiles({name:'synthetic-maintenance.zip',mimeType:'application/zip',buffer:Buffer.from(delivery.bytes)});await page.locator('#review-check').click();const summary=page.locator('#review-output summary').filter({hasText:/^冻结对象定位 · maint · /});await summary.waitFor({timeout:60000});if(!(await summary.evaluate(el=>el.parentElement.open)))await summary.click();await page.getByRole('button',{name:'定位当前 BIM · MAINT-PIPE',exact:true}).waitFor({timeout:60000});};
      const readModel=()=>page.evaluate(async doc=>{const {openBuildingLibrary}=await import('/core/building-library.js');const lib=await openBuildingLibrary();try{return await lib.get(doc);}finally{lib.close();}},doc);
      await inspect();await Promise.all([page.waitForURL(url=>url.pathname==='/bim.html'&&url.hash.startsWith('#maintenance-object?'),{waitUntil:'domcontentloaded'}),page.getByRole('button',{name:'定位当前 BIM · MAINT-PIPE',exact:true}).click()]);
      await page.waitForFunction(()=>document.getElementById('selection-id')?.textContent==='MAINT-PIPE'&&document.getElementById('toast')?.textContent.includes('已定位同版 BIM 对象'));
      const oldURL=page.url();assert.equal((await readModel()).sha256,saved.buildingRecord.sha256);
      await page.locator('#object-form [name=sz]').fill(String(pz-.14));await page.locator('#object-form [name=ez]').fill(String(pz-.14));await page.locator('#object-form button[type=submit]').click();
      await page.waitForFunction(async({doc,revision})=>{const {openBuildingLibrary}=await import('/core/building-library.js');const lib=await openBuildingLibrary();try{return (await lib.get(doc)).revision>revision;}finally{lib.close();}},{doc,revision:saved.buildingRecord.revision});
      const changed=await readModel();assert.notEqual(changed.sha256,saved.buildingRecord.sha256);assert.ok(Math.abs(changed.project.bim.elements.find(e=>e.id==='MAINT-PIPE').geometry.start[2]-(pz-.14))<1e-8);
      ws.project=changed.project;assert.equal((await runDesignProduction(ws)).tasks[0].status,'stale');t.projectKey=buildingProjectKey(ws.project);await pin();const revised=await runDesignProduction(ws);assert.equal(revised.tasks[0].status,'requires-correction',JSON.stringify(revised.tasks[0].error));assert.ok(Math.abs(revised.tasks[0].result.results.report.checks.find(c=>c.kernel==='circular').evidence.capsule.marginM+.09)<1e-8);assert.equal(revised.tasks[1].resultSHA256,initial.tasks[1].resultSHA256);
      await inspect();await page.getByRole('button',{name:'定位当前 BIM · MAINT-PIPE',exact:true}).click();await page.waitForFunction(()=>document.getElementById('review-status')?.dataset.error==='true');assert.match(await page.locator('#review-status').textContent(),/不一致/);assert.equal(new URL(page.url()).pathname,'/design-production.html');
      await page.goto(oldURL,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>!document.getElementById('error-banner')?.hidden&&document.getElementById('error-banner')?.textContent.includes('不一致'));
      assert.equal((await readModel()).sha256,changed.sha256);assert.equal(hash(delivery.bytes),originalHash);check('Verified maintenance finding navigates to the saved object, actual BIM edit invalidates old navigation and native recalculation preserves independent result',{fixture:i,oldArchiveSHA256:originalHash,oldModelSHA256:saved.buildingRecord.sha256,newModelSHA256:changed.sha256});
    }
  }finally{fs.rmSync(fixtureDir,{recursive:true,force:true});}
  assert.deepEqual(report.mutations,[]);assert.deepEqual(report.pageErrors,[]);check('The acceptance run made no server mutation and raised no browser exception');
  report.status='passed';
}catch(error){report.status='failed';report.error={name:error.name,message:error.message,stack:error.stack};report.pendingRequests=[...pendingRequests.values()];process.exitCode=1;if(page){report.failurePage=await page.evaluate(()=>({url:location.href,readyState:document.readyState,project:document.getElementById('platform-project-context')?.textContent,projectError:document.getElementById('platform-project-error')?.textContent,productionError:document.getElementById('production-error')?.textContent,productionNotice:document.getElementById('production-notice')?.textContent,productionState:document.getElementById('production-state')?.textContent,reviewStatus:document.getElementById('review-status')?.textContent,reviewError:document.getElementById('review-status')?.dataset.error,reviewDisclosures:[...document.querySelectorAll('#review-output details')].map(d=>({summary:d.querySelector(':scope > summary')?.textContent,open:d.open})),modelConnectionVisible:!!document.getElementById('project-model-connection')})).catch(()=>null);fs.mkdirSync(path.dirname(output),{recursive:true});await page.screenshot({path:output.replace(/\.json$/,'-failure.png'),fullPage:true}).catch(()=>{});}}
finally{
  report.finishedAt=new Date().toISOString();report.sourceHashes=Object.fromEntries(['scripts/validate-project-continuity.mjs','dist/project-shell.js','dist/project-shell.css','dist/core/project/browser-context.js','dist/engineering-ui.js','dist/design-production-ui.js','dist/agent-ui.js'].map(file=>[file,hash(fs.readFileSync(path.join(root,file)))]));
  fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');await browser?.close();await new Promise(resolve=>server.close(resolve));console.log(JSON.stringify({status:report.status,checks:report.checks.length,output,error:report.error?.message}));
}
