/** WP-004 / WP-005 / WP-006 local browser acceptance. Public analytical fixture.
 * Exercises the actual UI, IndexedDB, structural engines and downloaded archive.
 * No cloud backend, private project, native DWG or professional acceptance claim.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=path.resolve(import.meta.dirname,'..'),args=process.argv.slice(2);
const option=(name,fallback)=>{const i=args.indexOf(name);if(i<0)return fallback;if(!args[i+1]||args[i+1].startsWith('--'))throw new Error('Missing value for '+name);return args[i+1];};
const output=path.resolve(option('--output','artifacts/project-structure-delivery-browser.json'));
const stem=output.replace(/\.json$/i,''),startedAt=new Date().toISOString(),stamp=startedAt.replace(/[:.]/g,'-');
const hash=value=>createHash('sha256').update(value).digest('hex');
const sourceScript='scripts/validate-project-structure-delivery.mjs',scriptSHA256=hash(fs.readFileSync(path.join(root,sourceScript)));
const report={format:'tensorarchitect-project-structure-delivery-browser',schemaVersion:1,startedAt,
  scope:'Local HTTP server, real Chromium and IndexedDB. Public synthetic cantilever BIM and explicit provisional analytical conditions. Actual project UI, numerical engines and downloaded ZIP; independent Python ZIP and byte-hash inspection. Local API routes report unavailable. No private-project, backend, native DWG, complete structural-design or professional acceptance claim.',
  engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,productionWrites:false,
  checks:[],pageErrors:[],serverMutations:[],unavailableAPIReads:[],blockedExternalRequests:[],downloads:[],sourceChanges:[]};
const check=(name,details={})=>{report.checks.push({name,status:'passed',...details});console.log('PASS '+name);};
const near=(actual,expected,tolerance=1e-10)=>assert.ok(Math.abs(actual-expected)<=tolerance*Math.max(1,Math.abs(expected)),`${actual} != ${expected}`);
const servedSources=new Map(),mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg','.txt':'text/plain'};
const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(!['GET','HEAD'].includes(req.method)){report.serverMutations.push({method:req.method,path:pathname});res.writeHead(405);res.end();return;}
  if(pathname.startsWith('/api/')){report.unavailableAPIReads.push(pathname);res.writeHead(503,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({available:false,configured:false,error:'Local browser acceptance has no cloud backend.'}));return;}
  let file;
  try{file=path.resolve(root,'dist','.'+decodeURIComponent(pathname==='/'?'/index.html':pathname));}catch{res.writeHead(400);res.end();return;}
  if(!file.startsWith(path.join(root,'dist')+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
  const bytes=fs.readFileSync(file),relative=path.relative(root,file),sha256=hash(bytes),prior=servedSources.get(relative);
  if(prior&&prior!==sha256)report.sourceChanges.push({path:relative,before:prior,after:sha256});
  servedSources.set(relative,sha256);res.writeHead(200,{'Content-Type':mime[path.extname(file)]??'application/octet-stream','Cache-Control':'no-store'});res.end(req.method==='HEAD'?undefined:bytes);
});

// Independent archive acceptance deliberately uses Python stdlib, not the app's
// own ZIP reader or its exporter-side assertions.
const archiveInspection=String.raw`
import sys, json, zipfile, hashlib
with zipfile.ZipFile(sys.argv[1]) as z:
    assert z.testzip() is None, 'ZIP CRC failure'
    names=z.namelist()
    assert len(names)==len(set(names)), 'Duplicate ZIP member'
    assert all(not n.startswith('/') and '..' not in n.split('/') for n in names), 'Unsafe ZIP path'
    def read_json(name): return json.loads(z.read(name))
    def digest(name): return hashlib.sha256(z.read(name)).hexdigest()
    manifest=read_json('manifest.json')
    assert len(manifest['files'])==len({f['name'] for f in manifest['files']}), 'Duplicate manifest path'
    assert set(names)=={f['name'] for f in manifest['files']}|{'manifest.json'}, 'Manifest does not enumerate actual archive'
    for f in manifest['files']:
        raw=z.read(f['name'])
        assert len(raw)==f['bytes'] and hashlib.sha256(raw).hexdigest()==f['sha256'], f['name']
    baseline=read_json('project-baseline.json')
    index=read_json('delivery-index.json')
    execution=read_json('production-report.json')
    workspace=read_json('design-production.json')
    assert manifest['projectBaseline']['path']=='project-baseline.json'
    assert manifest['projectBaseline']['sha256']==digest('project-baseline.json')
    assert index['baselineFile']=='project-baseline.json' and index['baselineSHA256']==digest('project-baseline.json')
    assert baseline['production']['workspaceSHA256']==execution['workspaceSHA256']
    for field in ['project','model','production']:
        assert index[field]==baseline[field], field
    for f in index['files']:
        assert len(z.read(f['name']))==f['bytes'] and digest(f['name'])==f['sha256'], f['name']
    for task in index['tasks']:
        assert task['execution'] in names
        if task['calculationBook'] is not None: assert task['calculationBook'] in names
        for drawing in task['drawings']:
            assert drawing['dxf'] in names and drawing['svg'] in names
    for source in [manifest,baseline,index,execution]:
        assert source['readyForConstruction'] is False
    for source in [baseline,index]:
        assert source['engineeringApproved'] is False and source['regulatoryComplianceChecked'] is False
    assert index['cad']['conversionPerformed'] is False
    dxf=[n for n in names if n.lower().endswith('.dxf')]
    ifc=[n for n in names if n.lower().endswith('.ifc')]
    books=[n for n in names if n.endswith('/calculation-book.html')]
    for n in dxf:
        raw=z.read(n)
        assert b'SECTION' in raw and b'EOF' in raw, n
    for n in ifc:
        assert z.read(n).startswith(b'ISO-10303-21;'), n
    result={
        'fileCount':len(names),'manifestFileCount':len(manifest['files']),
        'manifestSHA256':digest('manifest.json'),'baselineFileSHA256':digest('project-baseline.json'),
        'allManifestHashesVerified':True,'allIndexHashesVerified':True,'allTaskReferencesVerified':True,
        'dxf':dxf,'ifc':ifc,'calculationBooks':books,
        'ifcContainsFixtureBeam':any(b'IFCBEAM(' in z.read(n) and b'TEST-BEAM' in z.read(n) for n in ifc),
        'bookContainsFrameMember':any(b'FRAME-MEMBER' in z.read(n) for n in books),
        'baseline':baseline,'index':index,'execution':execution,'workspace':workspace,
        'resolvedInputs':{t['id']:read_json(t['execution'].rsplit('/',1)[0]+'/resolved-input.json') for t in index['tasks'] if t['calculationBook'] is not None}
    }
    print(json.dumps(result,ensure_ascii=False))
`;
const inspectArchive=file=>JSON.parse(execFileSync(process.env.CODEX_PRIMARY_RUNTIME_PYTHON||'python3',['-c',archiveInspection,file],{encoding:'utf8',maxBuffer:32*1024*1024}));
const packetFacts=p=>({fileCount:p.fileCount,manifestFileCount:p.manifestFileCount,manifestSHA256:p.manifestSHA256,baselineFileSHA256:p.baselineFileSHA256,
  allManifestHashesVerified:p.allManifestHashesVerified,allIndexHashesVerified:p.allIndexHashesVerified,allTaskReferencesVerified:p.allTaskReferencesVerified,
  baseline:p.baseline,tasks:p.index.tasks,dxf:p.dxf,ifc:p.ifc,calculationBooks:p.calculationBooks,
  engineeringApproved:p.index.engineeringApproved,readyForConstruction:p.index.readyForConstruction,nativeDWGConversionPerformed:p.index.cad.conversionPerformed});
function cantilever(p,modelSHA256){
  assert.deepEqual(p.execution.tasks.map(t=>t.status),['prepared','calculated']);
  const [built,solved]=p.execution.tasks,caseResult=solved.result.results.loadCases[0];
  const tip=caseResult.nodes.find(n=>n.id==='TIP'),fixed=caseResult.nodes.find(n=>n.id==='ROOT'),P=12000,L=4,E=200e9,I=.003125;
  const expected={tipDisplacementZM:-P*L**3/(3*E*I),tipRotationYRad:P*L**2/(2*E*I),rootReactionZN:P,rootMomentYNM:-P*L};
  const actual={tipDisplacementZM:tip.displacement[2],tipRotationYRad:tip.rotation[1],rootReactionZN:fixed.reactionForces[2],rootMomentYNM:fixed.reactionMoments[1]};
  for(const key of Object.keys(expected))near(actual[key],expected[key]);
  assert.ok(caseResult.residuals.relativeGlobalForce<=caseResult.residuals.tolerance);
  assert.ok(caseResult.residuals.relativeGlobalMoment<=caseResult.residuals.tolerance);
  assert.equal(built.result.results.model.sourceModelHash,modelSHA256);
  assert.equal(solved.upstream[0].resultSHA256,built.resultSHA256);
  assert.equal(solved.input.model.members[0].objectId,'TEST-BEAM');
  assert.equal(p.resolvedInputs[solved.id].model.sourceModelHash,modelSHA256);
  assert.equal(p.bookContainsFrameMember,true);assert.equal(p.ifcContainsFixtureBeam,true);
  assert.ok(p.dxf.length>0&&p.ifc.length>0&&p.calculationBooks.length===2);
  return {method:'Euler-Bernoulli fixed cantilever with explicit point load, 4 m span; no engineering defaults',P_N:P,L_m:L,E_Pa:E,Iy_m4:I,expected,actual,tolerance:1e-10,residuals:caseResult.residuals,modelCanonicalSHA256:modelSHA256};
}
function explicitConditions(project){
  const b=project.buildings[0],l=project.levels[0],world=p=>[p[0]+b.x,p[1]+b.y,p[2]+l.elevation];
  const values={
    nodes:[{id:'ROOT',position:world([2,3,2]),restraints:[true,true,true,true,true,true]},{id:'TIP',position:world([6,3,2]),restraints:[false,false,false,false,false,false]}],
    memberAssignments:[{id:'FRAME-MEMBER',objectId:'TEST-BEAM',from:'ROOT',to:'TIP',materialId:'MAT',sectionId:'SEC',localY:[0,1,0]}],
    materials:[{id:'MAT',E:200e9,G:80e9,density:7850,source:'公开解析测试明确材料，不是项目默认材料'}],
    sections:[{id:'SEC',A:.15,Iy:.003125,Iz:.001125,J:.001,source:'公开解析矩形几何，J 为明确独立测试值'}],
    loadCases:[{id:'P',name:'公开竖向端载',source:'解析验证明确 12000 N，不是工程荷载',nodalLoads:[{nodeId:'TIP',forces:[0,0,-12000],moments:[0,0,0]}],memberLoads:[]}],
    combinations:[],toleranceM:1e-9,
  };
  return Object.fromEntries(Object.entries(values).map(([key,value])=>[key,{value,source:'公开解析验证的显式 '+key,status:'provisional'}]));
}

let browser,context,page,otherPage,downloadDirectory;
try{
  fs.mkdirSync(path.dirname(output),{recursive:true});
  const entry=process.env.ARCHITECT_PLAYWRIGHT_ENTRY??process.env.NATIVE_PLAYWRIGHT_ENTRY;
  if(!entry)throw new Error('Set ARCHITECT_PLAYWRIGHT_ENTRY to the Playwright entry.');
  const {chromium}=await import(pathToFileURL(entry).href);
  const launch={headless:true,args:['--no-sandbox'],...(process.env.ARCHITECT_CHROMIUM_PATH?{executablePath:process.env.ARCHITECT_CHROMIUM_PATH}:{})};
  if(process.env.ARCHITECT_CHROMIUM_MODULE){const module=(await import(pathToFileURL(process.env.ARCHITECT_CHROMIUM_MODULE).href)).default;launch.executablePath=await module.executablePath();launch.args=module.args;}
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch(launch);report.browser=await browser.version();
  context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true,serviceWorkers:'block'});context.setDefaultTimeout(30000);context.setDefaultNavigationTimeout(30000);
  await context.route('**/*',route=>{const request=route.request(),url=new URL(request.url());if(url.origin===origin)return route.continue();report.blockedExternalRequests.push({method:request.method(),url:request.url()});return route.abort('blockedbyclient');});
  context.on('page',p=>{p.on('pageerror',error=>report.pageErrors.push(error.message));p.on('dialog',dialog=>dialog.accept());});
  page=await context.newPage();page.on('download',d=>report.downloads.push({filename:d.suggestedFilename()}));
  downloadDirectory=fs.mkdtempSync(path.join(os.tmpdir(),'tensorarchitect-structure-delivery-'));
  const download=async(selector,name)=>{const pending=page.waitForEvent('download');await page.locator(selector).click();const event=await pending,file=path.join(downloadDirectory,name);await event.saveAs(file);assert.equal(await event.failure(),null);return file;};
  const run=async()=>{await page.locator('#production-run').click();await page.waitForFunction(()=>!document.getElementById('production-run').disabled&&!document.getElementById('production-report').disabled&&document.getElementById('production-notice').textContent.includes('已执行'));};
  const preview=async()=>{await page.locator('#production-structure-preview').click();await page.waitForSelector('#production-structure-preview-result[data-structure-state="ready"]');};
  await page.goto(origin+'/design-production.html',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('#production-structure-preview:not([disabled])');
  const fixture=await page.evaluate(async()=>{
    const {createBimProject}=await import('/core/bim-model.js'),{normalizeBuildingProject,buildingProjectKey}=await import('/core/building-project.js');
    const {openBuildingLibrary}=await import('/core/building-library.js'),{openPlatformProjectLibrary}=await import('/core/platform-project.js'),{hashJSON}=await import('/core/production-data.js');
    const model=createBimProject({id:'PUBLIC-STRUCTURAL-BROWSER',name:'公开解析悬臂 · 浏览器阶段验收',floorCount:1,width:24,depth:20});
    model.bim.elements.push({id:'TEST-BEAM',name:'公开解析验证 TEST-BEAM',category:'beam',levelId:model.levels[0].id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'公开合成软件验证，非实际委托工程',classification:null,properties:[],geometry:{kind:'segment',start:[2,3,2],end:[6,3,2],section:'rectangle',width:.3,height:.5,wallThickness:0}});
    const building=await openBuildingLibrary(),platform=await openPlatformProjectLibrary();
    try{const record=await building.create(normalizeBuildingProject(model)),project=await platform.ensureProjectForAlias({kind:'building',id:record.id,scope:'local'},{name:model.name});return {project,record,modelCanonicalSHA256:await hashJSON(record.project),modelKey:buildingProjectKey(record.project)};}finally{building.close();platform.close();}
  });
  report.fixture={publicSynthetic:true,projectId:fixture.project.id,documentId:fixture.record.id,modelLibraryRevision:fixture.record.revision,modelLibrarySHA256:fixture.record.sha256,modelCanonicalSHA256:fixture.modelCanonicalSHA256,objectId:'TEST-BEAM',lengthM:4};
  const projectURL=origin+'/design-production.html?platformProject='+encodeURIComponent(fixture.project.id)+'&project='+encodeURIComponent(fixture.record.id);
  await page.goto(projectURL,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.getElementById('production-model').textContent.includes('公开解析悬臂'));
  assert.equal(await page.locator('#production-count').textContent(),'0 项');
  check('The actual production page reads the selected canonical project and its saved public BIM without adding sample tasks',report.fixture);
  await preview();assert.match(await page.locator('#production-structure-preview-result').textContent(),/TEST-BEAM/);
  const templateFile=await download('#production-structure-download','empty-conditions.json'),template=JSON.parse(fs.readFileSync(templateFile,'utf8'));
  assert.equal(template.projectSHA256,fixture.modelCanonicalSHA256);assert.deepEqual(template.objectIds,['TEST-BEAM']);
  assert.equal(Object.keys(template.conditions).length,7);assert.ok(Object.values(template.conditions).every(x=>x.value===null&&x.status==='missing'));
  assert.ok(template.geometryReference.nodes.every(n=>n.restraints===null));assert.equal(template.geometryReference.sections[0].J,null);
  check('Real BIM preview and downloaded source-bound template preserve all seven missing analytical conditions',{templateSHA256:hash(fs.readFileSync(templateFile)),modelCanonicalSHA256:template.projectSHA256});
  await page.locator('#production-structure-apply').click();await page.waitForSelector('#production-structure-preview-result[data-structure-state="applied"]');
  assert.equal(await page.locator('#production-count').textContent(),'2 项');assert.equal(await page.locator('#production-missing').textContent(),'7 项');
  await run();assert.deepEqual(await page.locator('[data-task-status]').allTextContents(),['待补输入 / 上游阻断','待补输入 / 上游阻断']);
  const blockedFile=await download('#production-export','blocked-stage.zip'),blocked=inspectArchive(blockedFile);
  assert.deepEqual(blocked.execution.tasks.map(t=>t.status),['blocked','blocked']);assert.equal(blocked.execution.summary.executedCount,0);assert.equal(blocked.calculationBooks.length,0);
  assert.ok(blocked.index.tasks.every(t=>t.calculationBook===null&&t.resultUse==='diagnostic-or-pending'));
  report.blockedDelivery={zipSHA256:hash(fs.readFileSync(blockedFile)),...packetFacts(blocked)};
  check('Missing conditions generate two blocked tasks and a truthful partial stage package with no invented calculation book',{executedCount:0,missingConditionCount:7,taskCount:2,zipSHA256:report.blockedDelivery.zipSHA256,fileCount:blocked.fileCount});
  await preview();assert.equal(await page.locator('#production-structure-preview-result').getAttribute('data-structure-mode'),'update');
  const conditions={...template,conditions:explicitConditions(fixture.record.project)},conditionsText=JSON.stringify(conditions,null,2)+'\n';
  await page.locator('#production-structure-conditions').setInputFiles({name:'public-cantilever-conditions.json',mimeType:'application/json',buffer:Buffer.from(conditionsText)});
  await page.waitForFunction(()=>document.getElementById('production-notice').textContent.includes('已核对工程条件来源'));
  assert.equal(await page.locator('#production-missing').textContent(),'7 项','file staging must not modify inputs before apply');
  await page.locator('#production-structure-apply').click();await page.waitForSelector('#production-structure-preview-result[data-structure-state="applied"]');
  assert.equal(await page.locator('#production-count').textContent(),'2 项');assert.equal(await page.locator('#production-missing').textContent(),'0 项');
  await run();assert.deepEqual(await page.locator('[data-task-status]').allTextContents(),['已建模 / 已准备','已计算']);
  const solvedFile=await download('#production-export','solved-stage.zip'),solved=inspectArchive(solvedFile),oracle=cantilever(solved,fixture.modelCanonicalSHA256);
  assert.equal(solved.baseline.model.sha256,fixture.record.sha256);assert.equal(solved.baseline.model.revision,1);assert.equal(solved.baseline.project.id,fixture.project.id);
  assert.ok(solved.workspace.sources.some(s=>s.sha256===hash(conditionsText)));
  assert.ok(solved.workspace.parameters.every(p=>p.status==='provisional'));
  report.solvedDelivery={zipSHA256:hash(fs.readFileSync(solvedFile)),conditionsFileSHA256:hash(conditionsText),...packetFacts(solved),oracle};
  check('Explicit uploaded conditions update the same chain and actual browser calculation matches the independent cantilever solution',oracle);
  check('Downloaded ZIP has matching manifest, exact model and input baseline, actual index, two books, DXF and IFC',{zipSHA256:report.solvedDelivery.zipSHA256,fileCount:solved.fileCount,dxfCount:solved.dxf.length,ifcCount:solved.ifc.length,calculationBookCount:solved.calculationBooks.length});

  // A second live page saves through the real library CAS API. This deliberately
  // changes evidence omitted from buildingProjectKey, keeping geometry constant.
  // The check covers a cross-page change before export, not a claimed timing test
  // of every possible edit during archive generation (covered by unit tests).
  otherPage=await context.newPage();await otherPage.goto(projectURL,{waitUntil:'domcontentloaded'});
  await otherPage.waitForFunction(()=>document.getElementById('production-model').textContent.includes('公开解析悬臂'));
  const changed=await otherPage.evaluate(async id=>{
    const {openBuildingLibrary}=await import('/core/building-library.js'),{buildingProjectKey}=await import('/core/building-project.js'),{hashJSON}=await import('/core/production-data.js');
    const library=await openBuildingLibrary();try{const before=await library.get(id),next=structuredClone(before.project);next.provenance.note+='；公开浏览器并发验收：新增资料来源记录';const after=await library.save(id,next,{expectedRevision:before.revision});return {beforeKey:buildingProjectKey(before.project),afterKey:buildingProjectKey(after.project),beforeSHA256:before.sha256,afterSHA256:after.sha256,afterCanonicalSHA256:await hashJSON(after.project),revision:after.revision,note:after.project.provenance.note,history:await library.revisions(id)};}finally{library.close();}
  },fixture.record.id);
  assert.equal(changed.beforeKey,changed.afterKey);assert.notEqual(changed.beforeSHA256,changed.afterSHA256);assert.equal(changed.revision,2);
  const downloadCount=report.downloads.length;
  await page.locator('#production-export').click();
  await page.waitForFunction(()=>!document.getElementById('production-export').disabled&&document.getElementById('production-error').textContent.includes('BIM 已变化'));
  assert.equal(report.downloads.length,downloadCount,'stale export must never trigger a download');
  const refusedMessage=await page.locator('#production-error').textContent();
  const savedOldInput=await page.evaluate(async id=>{const {openPlatformProjectLibrary}=await import('/core/platform-project.js');const library=await openPlatformProjectLibrary();try{return (await library.getWorkspace(id,'production')).payload.workspace.project.provenance.note;}finally{library.close();}},fixture.project.id);
  assert.equal(savedOldInput,fixture.record.project.provenance.note);
  report.crossPageChange={scope:'A second tab changes model provenance before the old page exports; geometry and compact project key remain unchanged.',...changed,rejection:refusedMessage,downloadTriggered:false,oldInputPreserved:true};
  check('A real second-tab model save changes full SHA and blocks the old page export despite unchanged geometry key',{modelRevision:changed.revision,unchangedProjectKey:changed.afterKey,previousSHA256:changed.beforeSHA256,currentSHA256:changed.afterSHA256,rejection:refusedMessage,downloadTriggered:false});
  await page.locator('#production-rebind').click();await page.waitForFunction(()=>document.getElementById('production-notice').textContent.includes('相关任务已显式接续'));
  assert.equal(await page.locator('#production-report').isDisabled(),true);
  await run();const reboundFile=await download('#production-export','explicitly-rebound-stage.zip'),rebound=inspectArchive(reboundFile),reboundOracle=cantilever(rebound,changed.afterCanonicalSHA256);
  assert.equal(rebound.baseline.model.revision,2);assert.equal(rebound.baseline.model.sha256,changed.afterSHA256);assert.notEqual(rebound.baseline.production.workspaceSHA256,solved.baseline.production.workspaceSHA256);
  assert.deepEqual(rebound.index.tasks.map(t=>t.id),solved.index.tasks.map(t=>t.id));assert.ok(changed.history.some(h=>h.revision===1&&h.sha256===fixture.record.sha256));
  report.reboundDelivery={zipSHA256:hash(fs.readFileSync(reboundFile)),...packetFacts(rebound),oracle:reboundOracle};
  check('Explicit current-model rebind invalidates old results and recalculation exports the new revision while retaining source history',{modelRevision:rebound.baseline.model.revision,modelSHA256:rebound.baseline.model.sha256,canonicalSourceModelSHA256:changed.afterCanonicalSHA256,productionRevision:rebound.baseline.production.revision,zipSHA256:report.reboundDelivery.zipSHA256});

  report.screenshots=[];
  for(const width of [390,1440]){
    await page.setViewportSize({width,height:width<768?844:1000});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const layout=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,controls:['production-structure-preview','production-structure-apply','production-rebind','production-export'].map(id=>{const r=document.getElementById(id).getBoundingClientRect();return {id,left:r.left,right:r.right,width:r.width,height:r.height};}),deliveryContainers:['#production-delivery','#production-files','.production-delivery-index','.production-delivery-index .production-table-scroll'].map(selector=>{const el=document.querySelector(selector),r=el.getBoundingClientRect(),css=getComputedStyle(el);return {selector,left:r.left,right:r.right,width:r.width,scrollWidth:el.scrollWidth,display:css.display,minWidth:css.minWidth,gridTemplateColumns:css.gridTemplateColumns,overflowX:css.overflowX};})}));
    assert.ok(layout.scrollWidth<=layout.viewport+1,JSON.stringify(layout));assert.ok(layout.controls.every(r=>r.left>=0&&r.right<=width+1&&r.width>0&&r.height>=35),JSON.stringify(layout));
    const screenshot=stem+(width<768?'-mobile.png':'-desktop.png');await page.screenshot({path:screenshot,fullPage:true});report.screenshots.push({path:path.relative(root,screenshot),sha256:hash(fs.readFileSync(screenshot))});
    check('Current structural task and delivery controls fit '+width+'px without horizontal page overflow',layout);
  }
  // Reuse the independent four-level calculation fixture. Keep it outside
  // the deployed assets and exercise the actual JSON upload and ZIP download.
  execFileSync(process.execPath,['--test','--test-name-pattern=independent four-level axial series',
    'tests/structural/wall-plate-frame.test.mjs'],{cwd:root,env:{...process.env,TA_PUBLIC_BUILDING_REVIEW:downloadDirectory}});
  const {reviewedCagePacket}=await import('../tests/project-delivery/rc-delivery-fixture.mjs');
  const loadFixture=name=>JSON.parse(fs.readFileSync(path.join(downloadDirectory,name+'.json'),'utf8'));
  const input=await reviewedCagePacket(loadFixture('project'),loadFixture('packet'));
  fs.writeFileSync(path.join(downloadDirectory,'rc-packet.json'),JSON.stringify(input),{flag:'wx'});
  const multi=await page.evaluate(async model=>{
    const {openBuildingLibrary}=await import('/core/building-library.js');
    const {openPlatformProjectLibrary}=await import('/core/platform-project.js');
    const {createProductionController,createProductionProjectStore,attachProductionProjectModel}=await import('/design-production-ui.js');
    const {createDesignProduction,createProductionTask}=await import('/core/design-production.js');
    const building=await openBuildingLibrary(),platform=await openPlatformProjectLibrary();
    try {
      const record=await building.create(model);
      const project=await platform.ensureProjectForAlias({kind:'building',id:record.id,scope:'local'},{name:'Public four-storey replay'});
      const workspace=attachProductionProjectModel(createDesignProduction({name:project.name}),record,{projectId:project.id});
      workspace.tasks=[createProductionTask('architecture.schedules',{taskId:'arch',project:record.project,example:true})];
      const controller=createProductionController(),store=createProductionProjectStore(platform,project.id);
      controller.load(workspace);await store.load();await store.save(controller.session());
      return {id:project.id,doc:record.id,sha:record.sha256};
    } finally { building.close();platform.close(); }
  },JSON.parse(fs.readFileSync(path.join(downloadDirectory,'project.json'),'utf8')));
  await page.goto(origin+'/design-production.html?platformProject='+encodeURIComponent(multi.id)+'&project='+encodeURIComponent(multi.doc));
  await page.waitForSelector('#production-whole-check:enabled');
  const whole=page.locator('#production-whole-result');
  await page.locator('#production-whole-check').click();
  await page.waitForSelector('#production-whole-gaps:enabled');
  assert.match(await whole.textContent(),/待补结构条件/);
  const mode=page.locator('#production-whole-skyline');
  const pairs=page.locator('#production-whole-joints');
  const recalculate=async()=>{
    await page.locator('#production-whole-check').click();
    await page.waitForFunction(()=>!document.querySelector('#production-whole-check').disabled);
    return page.locator('#production-whole-status').textContent();
  };
  await page.locator('#production-whole-packet').setInputFiles(path.join(downloadDirectory,'packet.json'));
  await mode.selectOption('skyline-v1');
  assert.match(await recalculate(),/已复算/);
  assert.match(await whole.textContent(),/Skyline 稀疏静力求解/);
  await page.locator('#production-whole-packet').setInputFiles(path.join(downloadDirectory,'rc-packet.json'));
  assert.match(await recalculate(),/重建同版复核包/);
  assert.equal(await whole.textContent(),'');
  assert.equal(await pairs.isDisabled(),true);
  await mode.selectOption('input');
  check('Explicit Skyline recomputes a plain packet and refuses to silently rebind a previously reviewed cage');
  await page.locator('#production-whole-check').click();
  await page.waitForFunction(()=>!document.querySelector('#production-whole-gaps').disabled||
    document.querySelector('#production-whole-status').textContent.startsWith('未附入交付包'));
  assert.ok(await page.locator('#production-whole-gaps').isEnabled(),await page.locator('#production-whole-status').textContent());
  assert.match(await whole.textContent(),/整栋静力候选/);
  assert.match(await whole.textContent(),/已映射 41 \/ 41/);
  await run();
  const archive=await download('#production-export','four-storey.zip');
  const issuedSHA256=hash(fs.readFileSync(archive));
  await page.locator('#stage-receiving > summary').click();
  await page.locator('#stage-receive-file').setInputFiles(archive);
  await page.locator('#stage-receive-hash').fill(issuedSHA256);
  await page.locator('#stage-receive-check').click();
  await page.waitForSelector('#stage-receive-save:enabled');
  const received=JSON.parse(fs.readFileSync(await download('#stage-receive-save','four-storey-receipt.json'),'utf8'));
  assert.equal(received.archiveSHA256,issuedSHA256);
  assert.equal(received.model.sha256,multi.sha);
  assert.equal(received.wholeBuilding.recomputed,true);
  assert.equal(received.wholeBuilding.caseCount,2);
  assert.equal(received.wholeBuilding.gapCount,0);
  assert.deepEqual(received.wholeBuilding.memberReview,{endRows:128,controlRows:768,rcStations:128,
    cageReferences:32,referenceDXF:64,quantityRelease:false});
  assert.match(await whole.textContent(),/64 张截面与立面参考 DXF/);
  const joint=received.wholeBuilding.jointReview;
  assert.equal(joint.referenceDXF,16);
  assert.equal(joint.memberPairs,84);
  assert.equal(joint.openEnds,240);
  assert.equal(joint.clashCandidates,88);
  assert.equal(joint.anchorageVerified,false);
  assert.equal(joint.quantityRelease,false);
  assert.match(await whole.textContent(),/16 张三视图参考 DXF/);
  const csv=fs.readFileSync(await download('#production-whole-joints','joint-pairs.csv'),'utf8');
  assert.equal(csv.trim().split('\n').length,85);
  check('The joint download covers all member pairs and the receipt records unresolved geometry',joint);
  const {receiveStageDelivery}=await import('../dist/core/project-delivery/stage-receipt.js');
  const nodeReceipt=await receiveStageDelivery(new Uint8Array(fs.readFileSync(archive)),{expectedSHA256:issuedSHA256});
  assert.deepEqual(nodeReceipt.wholeBuilding,received.wholeBuilding);
  check('Chromium export reopens in Node with all 64 CAD references and simultaneous end forces',
    {memberReview:nodeReceipt.wholeBuilding.memberReview,reportSHA256:nodeReceipt.wholeBuilding.reportSHA256});
  const save=process.env.TA_PUBLIC_CAGE_CAPTURE;
  if(save){
    fs.copyFileSync(archive,path.join(save,'four-storey.zip'),fs.constants.COPYFILE_EXCL);
    fs.writeFileSync(path.join(save,'four-storey-receipt.json'),JSON.stringify(received,null,2)+'\n',{flag:'wx'});
  }
  assert.equal(received.drawingRegister.deliverableCount,33);
  assert.equal(received.drawingRegister.sourceIFCCount,1);
  assert.equal(received.readyForConstruction,false);
  check('Four-storey inventory, reviewed static solve and downloaded ZIP replay match the saved model and actual drawings',
    {issuedSHA256,wholeBuilding:received.wholeBuilding,drawingRegister:received.drawingRegister});
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const narrow=await page.evaluate(()=>{
    const viewport=document.documentElement.clientWidth;
    const controls=['production-whole-packet','production-whole-check','stage-receive-hash','stage-receive-check'].map(id=>{
      const {left,right}=document.getElementById(id).getBoundingClientRect();
      return {id,left,right};
    });
    return {viewport,controls,width:document.documentElement.scrollWidth};
  });
  assert.ok(narrow.width<=narrow.viewport+1 && narrow.controls.every(c=>c.left>=0&&c.right<=narrow.viewport+1),JSON.stringify(narrow));
  await page.locator('#production-whole-reset').click();
  assert.equal(await whole.textContent(),'');
  assert.equal(await page.locator('#production-files').textContent(),'');
  assert.equal(await pairs.isDisabled(),true);
  check('Narrow-screen structural review fits and clearing its packet retracts the previous export');

  assert.deepEqual(report.serverMutations,[]);assert.deepEqual(report.pageErrors,[]);
  assert.ok(report.blockedExternalRequests.every(r=>['GET','HEAD'].includes(r.method)));
  for(const [file,sha256] of servedSources)if(hash(fs.readFileSync(path.join(root,file)))!==sha256)report.sourceChanges.push({path:file,before:sha256,after:hash(fs.readFileSync(path.join(root,file)))});
  assert.deepEqual(report.sourceChanges,[],'served sources changed during acceptance; rerun exact sources');assert.equal(hash(fs.readFileSync(path.join(root,sourceScript))),scriptSHA256);
  check('The browser used unchanged source bytes, no server mutation and no uncaught browser exception',{servedFileCount:servedSources.size,unavailableAPIReads:[...new Set(report.unavailableAPIReads)]});
  report.status='passed';
}catch(error){
  report.status='failed';report.error={name:error.name,message:error.message,stack:error.stack};process.exitCode=1;
  if(page){report.failurePage=await page.evaluate(()=>({url:location.href,readyState:document.readyState,project:document.getElementById('platform-project-context')?.textContent,notice:document.getElementById('production-notice')?.textContent,error:document.getElementById('production-error')?.textContent,structureStatus:document.getElementById('production-structure-status')?.textContent,structureState:document.getElementById('production-structure-preview-result')?.dataset.structureState,taskStates:[...document.querySelectorAll('[data-task-status]')].map(el=>el.textContent)})).catch(()=>null);
    const screenshot=stem+'-'+stamp+'-failure.png';fs.mkdirSync(path.dirname(screenshot),{recursive:true});await page.screenshot({path:screenshot,fullPage:true}).then(()=>{report.failureScreenshot=path.relative(root,screenshot);}).catch(()=>{});
  }
}finally{
  report.finishedAt=new Date().toISOString();report.sourceHashes={[sourceScript]:scriptSHA256,...Object.fromEntries([...servedSources].sort(([a],[b])=>a.localeCompare(b)))};
  fs.mkdirSync(path.dirname(output),{recursive:true});
  // A later successful rerun must not erase the record of an actual failure.
  if(fs.existsSync(output)){
    try{const previous=JSON.parse(fs.readFileSync(output,'utf8'));if(previous.status==='failed'){const previousStamp=String(previous.startedAt??'unknown').replace(/[^\w-]/g,'-'),retained=stem+'-'+previousStamp+'-failed.json';if(!fs.existsSync(retained))fs.copyFileSync(output,retained,fs.constants.COPYFILE_EXCL);}}catch{}
  }
  if(report.status==='failed'){report.retainedFailureReport=path.basename(stem+'-'+stamp+'-failed.json');fs.writeFileSync(stem+'-'+stamp+'-failed.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});}
  report.priorFailureReports=fs.readdirSync(path.dirname(output)).filter(name=>name.startsWith(path.basename(stem)+'-')&&name.endsWith('-failed.json'));
  fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
  await browser?.close();if(server.listening)await new Promise(resolve=>server.close(resolve));
  if(downloadDirectory)fs.rmSync(downloadDirectory,{recursive:true,force:true});
  console.log(JSON.stringify({status:report.status,checks:report.checks.length,output,error:report.error?.message}));
}
