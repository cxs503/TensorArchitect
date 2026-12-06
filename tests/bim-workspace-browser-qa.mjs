/** Actual Chromium UI + Web Workers + SQLite/filesystem CDE. No provider mocks. */
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs/promises';
import {Readable} from 'node:stream';
import {createHash} from 'node:crypto';
import {createSiteWorker} from '../server/site-worker.js';
import {createCloudflareModelGateway} from '../server/cloudflare-model.js';
import {consumeCdeJobs} from '../server/cde-service.js';
import {openCdeD1,openFileR2} from './helpers/cde-storage.mjs';

const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'artifacts/bim-workspace');
const args=process.argv.slice(2),record=args.includes('--record')?path.resolve(args[args.indexOf('--record')+1]):null;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function sourceEvidence(){
  const walk=async folder=>(await Promise.all((await fs.readdir(folder,{withFileTypes:true})).map(v=>v.isDirectory()?walk(path.join(folder,v.name)):[path.join(folder,v.name)]))).flat();
  const files=[...await walk(path.join(root,'dist')),...await walk(path.join(root,'server'))].filter(f=>/\.(js|css|html|wasm)$/.test(f)&&!/[\\/](downloads|docs)[\\/]/.test(f)&&!f.includes(path.join('dist','server')+path.sep)).sort();
  const sourceHashes=Object.fromEntries(await Promise.all(files.map(async file=>[path.relative(root,file).replaceAll(path.sep,'/'),sha(await fs.readFile(file))])));
  return {sourceHashes,sourceContentSHA256:sha(JSON.stringify(sourceHashes))};
}
const sourceStart=await sourceEvidence(),startedAt=new Date().toISOString(),checks=[],pageErrors=[];
await fs.mkdir(out,{recursive:true});
const db=openCdeD1(':memory:'),bucket=await openFileR2(),queued=[];
const env={DB:db,BIM_BUCKET:bucket,BIM_JOBS:{async send(message){queued.push(message);}}};env.DESIGN_GATEWAY=createCloudflareModelGateway(env);
const mime={'.js':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.svg':'image/svg+xml','.zip':'application/zip'};
const app=createSiteWorker(async pathname=>{
  const target=path.resolve(root,'dist','.'+decodeURIComponent(pathname==='/'?'/index.html':pathname));
  if(!target.startsWith(path.join(root,'dist')+path.sep))return null;
  try{return new Response(await fs.readFile(target),{headers:{'content-type':mime[path.extname(target)]||'application/octet-stream'}});}catch{return null;}
});
const server=http.createServer(async(req,res)=>{
  try{
    // This identity adapter exists only in a loopback-bound acceptance server.
    const headers=new Headers(req.headers);headers.set('oai-authenticated-user-id','browser-acceptance-owner');
    const request=new Request('http://'+req.headers.host+req.url,{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)?{body:Readable.toWeb(req),duplex:'half'}:{})});
    const response=await app.fetch(request,env,{});res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch(error){res.writeHead(500);res.end(error.message);}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const {chromium}=await import(process.env.BIM_PLAYWRIGHT_MODULE||'playwright');
let launch={headless:true,args:['--no-sandbox']};if(process.env.BIM_CHROMIUM_MODULE){const {default:chrome}=await import(process.env.BIM_CHROMIUM_MODULE);launch={headless:true,executablePath:await chrome.executablePath(),args:chrome.args};}
const browser=await chromium.launch(launch),context=await browser.newContext({viewport:{width:1500,height:1000},acceptDownloads:true}),page=await context.newPage();
page.setDefaultTimeout(20000);page.on('pageerror',error=>pageErrors.push(error.message));page.on('dialog',dialog=>dialog.accept());
const check=(name,evidence={})=>{checks.push({name,status:'passed',...evidence});console.log('PASS '+name);};
const project=()=>page.evaluate(async()=>{const {openBuildingLibrary}=await import('./core/building-library.js'),library=await openBuildingLibrary();try{return (await library.get(new URL(location).searchParams.get('project'))).project;}finally{library.close();}});
const noError=async()=>assert.equal(await page.locator('#error-banner').isVisible(),false,await page.locator('#error-banner').textContent());
async function waitProject(fn){for(let i=0;i<100;i++){const p=await project();if(fn(p)){await noError();return p;}await page.waitForTimeout(100);}throw new Error('Persistent project did not reach expected state: '+await page.locator('#error-banner').textContent());}
async function download(selector,filename){const event=page.waitForEvent('download');await page.locator(selector).click();const file=await event,target=path.join(out,filename||file.suggestedFilename());await file.saveAs(target);return {path:target,bytes:await fs.readFile(target)};}
async function delayedFormSubmit(id,pattern,method='POST'){
  let reached,release,finished;const seen=new Promise(resolve=>{reached=resolve;}),gate=new Promise(resolve=>{release=resolve;}),done=new Promise(resolve=>{finished=resolve;});
  const handler=async route=>{if(route.request().method()!==method)return route.continue();const response=await route.fetch();reached();await gate;await route.fulfill({response});finished();};
  await page.route(pattern,handler);
  try{await page.locator('#'+id+' button[type=submit]').click();await Promise.race([seen,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('No real form response observed for '+id)),20000);timer.unref();})]);assert.equal(await page.locator('#'+id).evaluate(form=>form.getAttribute('aria-busy')==='true'&&[...form.elements].every(control=>control.disabled)),true,id+' must protect submitted fields while the real response is delayed');release();await done;await page.waitForFunction(id=>document.getElementById(id)?.dataset.submitting!=='true',id);await noError();}
  finally{release();await page.unroute(pattern,handler);}
}
const tab=id=>page.locator('[data-page='+id+']').click();
const engineeringTab=id=>page.locator('[data-engineering-tab='+id+']').click();
async function compute(){await page.locator('#engineering-run').click();await page.waitForFunction(()=>document.getElementById('engineering-progress').textContent.includes('计算已完成'));await noError();}
let finalReport;
try{
  await page.goto(base+'/bim.html');await page.locator('[data-select-object]').first().waitFor();assert.equal(await page.locator('[data-select-object]').count(),130);
  await tab('authoring');await page.locator('#integrated-example').click();let p=await waitProject(p=>p.id.startsWith('INTEGRATED-'));
  assert.equal(await page.locator('[data-select-object]').count(),106);assert.ok(p.bim.authoring.walls.length>20);assert.equal(p.bim.engineering.structure.members.length,1);
  check('integrated authoring, stair core, structures and MEP load as one persisted project',{objects:106});
  await tab('engineering');await compute();assert.match(await page.locator('#engineering-content').innerText(),/已求解/);assert.equal(await page.locator('.eng-figure svg').count(),1);
  await engineeringTab('mep');assert.match(await page.locator('#engineering-content').innerText(),/收敛|已求解/);
  await engineeringTab('lifecycle');await page.locator('#lifecycle-day').fill('10');await page.locator('#lifecycle-day').dispatchEvent('input');await page.waitForTimeout(250);assert.match(await page.locator('#lifecycle-caption').innerText(),/第 10 天/);assert.ok(await page.locator('#lifecycle-canvas').getAttribute('data-renderer'));
  await page.screenshot({path:path.join(out,'lifecycle-4d.png'),fullPage:true});
  const engineering=JSON.parse((await download('#engineering-export','engineering.json')).bytes);
  assert.equal(engineering.report.structure.status,'solved');assert.equal(engineering.report.mep.converged,true);assert.equal(engineering.report.lifecycle.schedule.durationDays,32);
  check('actual frame/flow calculations, readable evidence, CPM and model-linked 4D slider',{maxDisplacement:engineering.report.structure.maxDisplacement,continuityResidual:engineering.report.mep.residuals.continuityM3s});
  await page.locator('#eng-task [name=id]').selectOption('TASK-FRAME');await page.locator('#eng-task [name=name]').fill('主体施工 · 编辑回归');await page.locator('#eng-task button[type=submit]').click();p=await waitProject(p=>p.bim.engineering.lifecycle.tasks.find(t=>t.id==='TASK-FRAME').name==='主体施工 · 编辑回归');assert.equal(p.bim.engineering.lifecycle.tasks.find(t=>t.id==='TASK-FRAME').dependencies[0].lagDays,1);
  await page.locator('#eng-cost [name=id]').selectOption('COST-STRUCTURE');assert.equal(await page.locator('#eng-cost [name=quantity]').inputValue(),'');await page.locator('#eng-cost [name=unitRate]').fill('100');await page.locator('#eng-cost button[type=submit]').click();p=await waitProject(p=>p.bim.engineering.lifecycle.costItems.find(c=>c.id==='COST-STRUCTURE').unitRate===100);assert.equal(p.bim.engineering.lifecycle.costItems.find(c=>c.id==='COST-STRUCTURE').quantity,null);
  check('editing tasks preserves dependency lag and model-quantity cost items accept an unknown manual quantity');

  await tab('authoring');await page.locator('#author-wall [name=name]').fill('尚未提交的墙草稿');await page.locator('#author-construction [name=typeId]').selectOption('AT-WALL');
  const layerInput=page.locator('#construction-layers [data-layer=name]').first();const oldLayer=await layerInput.inputValue();await layerInput.fill('保留的做法草稿');
  await page.locator('#author-construction [name=typeId]').selectOption('AT-SLAB');await page.locator('#author-construction [name=typeId]').selectOption('AT-WALL');assert.equal(await page.locator('#construction-layers [data-layer=name]').first().inputValue(),'保留的做法草稿');assert.equal(await page.locator('#author-construction [name=typeId]').inputValue(),'AT-WALL');
  const firstWall=p.bim.authoring.walls[0].id,secondWall=p.bim.authoring.walls[1].id;await page.locator('#author-object [name=collection]').selectOption('walls');await page.locator('#author-object [name=id]').selectOption(firstWall);await page.locator('#author-object [name=name]').fill('第一面墙的未提交草稿');await page.locator('#author-object [name=id]').selectOption(secondWall);assert.notEqual(await page.locator('#author-object [name=name]').inputValue(),'第一面墙的未提交草稿');await page.locator('#author-object [name=id]').selectOption(firstWall);assert.equal(await page.locator('#author-object [name=name]').inputValue(),'第一面墙的未提交草稿');
  assert.equal(await page.locator('#author-object [name=id]').inputValue(),firstWall);const layersBefore=await page.locator('.construction-row').count();await page.locator('#construction-add').click();assert.equal(await page.locator('.construction-row').count(),layersBefore+1);await page.locator('.construction-row').last().locator('[data-layer-remove]').click();assert.equal(await page.locator('.construction-row').count(),layersBefore);
  check('separate object and construction-type drafts preserve target identity and interactive controls after switching');
  const level=p.levels[0];await page.locator('#author-level').locator('..').locator('summary').click();await page.locator('#author-level [name=id]').selectOption(level.id);await page.locator('#author-level [name=height]').fill(String(level.height+.1));await page.locator('#author-level button[type=submit]').click();p=await waitProject(p=>p.levels[0].height===level.height+.1);
  assert.equal(await page.locator('#author-wall [name=name]').inputValue(),'尚未提交的墙草稿');assert.equal(await page.locator('#construction-layers [data-layer=name]').first().inputValue(),'保留的做法草稿');
  await page.locator('#construction-layers [data-layer=name]').first().fill(oldLayer);await page.locator('#author-construction button[type=submit]').click();await noError();
  await tab('engineering');await engineeringTab('structure');await compute();assert.match(await page.locator('#engineering-content').innerText(),/过期|变化|stale/);
  check('linked level edits preserve other form drafts and invalidate affected analysis');

  // Use a fresh, retained project for reproducible remaining workflows.
  await tab('authoring');await page.locator('#integrated-example').click();p=await waitProject(p=>p.levels[0].height===level.height);const modelId=p.id;
  await tab('engineering');await engineeringTab('measurement');await page.locator('#eng-measurement [name=source]').fill('浏览器验收项目计量要求');await page.locator('#eng-measurement [name=basis]').fill('固定类别优先级的实体交接扣减，仅检验实现，不表示法定计量规范。');await page.locator('#eng-measurement [name=confirmed]').check();await page.locator('#eng-measurement button[type=submit]').click();await page.locator('[data-eng-action=measurement-export]').waitFor({timeout:60000});
  const measurement=JSON.parse((await download('[data-eng-action=measurement-export]','measurement.json')).bytes);assert.ok(measurement.measurement.deductions.length>0);assert.ok(measurement.measurement.totals.unknownCount>0);assert.ok(measurement.cost.totals.some(t=>t.unpricedCount>0));
  check('worker-based geometric joint measurement reports deductions and preserves unknown costs',{deductions:measurement.measurement.deductions.length,unknown:measurement.measurement.totals.unknownCount});

  await engineeringTab('spatial');const f='#eng-spatial ';await page.locator(f+'[name=exitDoorIds]').fill('A0-D0');await page.locator(f+'[name=source]').fill('软件验收自定义阈值');await page.locator(f+'[name=region]').fill('综合验收示例');await page.locator(f+'[name=minDoorWidth]').fill('.9');await page.locator(f+'[name=minCorridorWidth]').fill('.8');await page.locator(f+'[name=maxTravelDistance]').fill('100');await page.locator(f+'button[type=submit]').click();await waitProject(p=>p.bim.engineering.spatial?.nodes.length>0);await page.waitForFunction(()=>document.querySelector('.eng-results')?.textContent.includes('路线')||document.querySelector('.eng-results')?.textContent.includes('空间'));await noError();
  check('project-sourced spatial thresholds generate and check real navigation geometry');

  await tab('federation');await page.locator('#reference-file').setInputFiles(path.join(root,'tests/fixtures/ifc-external/ifc4-millimetre-rotated.ifc'));p=await waitProject(p=>p.bim.federation?.models.length===1);assert.ok(p.bim.federation.models[0].elements.some(e=>e.mesh));
  await page.locator('#reference-placement [name=x]').fill('-1');await page.locator('#reference-placement button[type=submit]').click();p=await waitProject(p=>p.bim.federation.models[0].transform.translation[0]===-1);assert.ok(p.bim.federation.models[0].sourceSHA256);
  check('real third-party IFC WASM import, source GUID geometry and reversible federation placement',{elements:p.bim.federation.models[0].elements.length});
  const scene=JSON.parse((await download('#blender-export','blender-scene.json')).bytes),box=scene.objects.find(o=>o.editableTransform&&o.category==='equipment');assert.ok(box);
  const returned={format:'tensorarchitect-blender-return',schemaVersion:1,projectId:scene.projectId,projectKey:scene.projectKey,sourceSHA256:scene.sourceSHA256,objects:scene.objects.map(o=>({id:o.id,ifcGuid:o.ifcGuid,meshFingerprint:o.meshFingerprint,matrix:[[1,0,0,o.id===box.id?.1:0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]}))};
  const oldX=p.bim.elements.find(e=>e.id===box.id).geometry.x;await page.locator('#blender-return-file').setInputFiles({name:'blender-return.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(returned))});p=await waitProject(p=>Math.abs(p.bim.elements.find(e=>e.id===box.id).geometry.x-oldX-.1)<1e-8);
  check('Blender scene export and version/GUID/mesh-verified transform return UI',{objects:scene.objects.length,returnedObject:box.id});

  await tab('agent');await page.locator('#bim-actions-form').locator('..').locator('summary').click();const target=p.bim.elements.find(e=>e.category==='equipment'),actions=[{tool:'model',arguments:{op:'update',collection:'elements',id:target.id,changes:{name:'工具事务验收设备'}},reason:'验收对象名称修改'}];await page.locator('#bim-actions-form [name=actions]').fill(JSON.stringify(actions));await page.locator('#bim-actions-form button[type=submit]').click();await page.waitForFunction(()=>!document.getElementById('bim-agent-adopt').disabled);assert.equal((await project()).bim.elements.find(e=>e.id===target.id).name,target.name);await page.locator('#bim-agent-adopt').click();p=await waitProject(p=>p.bim.elements.find(e=>e.id===target.id).name==='工具事务验收设备');assert.ok(p.designRuns.some(r=>r.role==='bim-agent'));
  check('AI tool workflow performs actual preview, keeps original until adoption and replays validated actions',{liveProvider:false});

  await tab('coordination');await page.locator('#issue-form [name=title]').fill('综合项目云端协调');await page.locator('#issue-form [name=objectIds]').fill(target.id);await page.locator('#issue-form [name=note]').fill('需要在当前模型版本完成复核');await page.locator('#issue-form button[type=submit]').click();p=await waitProject(p=>p.bim.issues.length>0);
  await tab('cloud');await page.locator('#cde-refresh').click();await page.waitForFunction(()=>document.getElementById('cde-status').textContent.includes('已连接'));await page.locator('#cde-workspace-create [name=name]').fill('浏览器实际持久化验收');await page.locator('#cde-workspace-create button[type=submit]').click();await page.waitForFunction(()=>document.getElementById('cde-current').textContent.includes('下次保存'));
  await page.locator('#cde-model-save [name=name]').fill(p.name);await delayedFormSubmit('cde-model-save','**/api/cde/workspaces/*/models');await page.locator('[data-cde-model]').first().waitFor();await noError();const cloud=db.sqlite.prepare('SELECT * FROM cde_models').get();assert.equal(cloud.revision,1);assert.ok((await bucket.files()).length);
  await page.locator('#cde-member [name=userId]').fill('browser-reviewer');await page.locator('#cde-member [name=role]').selectOption('reviewer');await delayedFormSubmit('cde-member','**/api/cde/workspaces/*/members','PUT');await page.waitForFunction(()=>document.getElementById('cde-members').textContent.includes('browser-reviewer'));await page.locator('#cde-member [name=role]').selectOption('viewer');await page.locator('#cde-member button[type=submit]').click();for(let i=0;i<50&&db.sqlite.prepare("SELECT revision FROM cde_members WHERE user_id='browser-reviewer'").get()?.revision!==2;i++)await page.waitForTimeout(50);assert.equal(db.sqlite.prepare("SELECT revision FROM cde_members WHERE user_id='browser-reviewer'").get().revision,2);
  await page.locator('#cde-sync-issues').click();await page.locator('[data-cde-issue]').first().waitFor();await page.locator('[data-cde-issue]').first().click();await page.locator('#cde-issue-edit [name=comment]').fill('已经按云端绑定版本复核');await page.locator('#cde-issue-edit [name=status]').selectOption('in-progress');await delayedFormSubmit('cde-issue-edit','**/api/cde/workspaces/*/models/*/issues');await page.waitForFunction(()=>document.getElementById('cde-issues').textContent.includes('已经按云端绑定版本复核'));assert.equal(db.sqlite.prepare('SELECT revision FROM cde_issues').get().revision,2);
  check('CDE UI persists actual immutable bytes, revisions, member CAS and issue discussions while protecting in-flight edits',{storage:'real SQLite + filesystem R2-compatible adapter'});

  await page.locator('#cde-job').click();await page.waitForFunction(()=>document.getElementById('cde-jobs').textContent.includes('排队'));assert.equal(queued.length,1);await consumeCdeJobs({messages:queued.splice(0).map(body=>({body,ack(){},retry(){throw new Error('Unexpected job retry');}}))},env);await page.locator('#cde-refresh').click();await page.locator('[data-cde-job][data-action=result]').waitFor();const job=JSON.parse((await download('[data-cde-job][data-action=result]','cloud-job-result.json')).bytes);assert.equal(job.job.status,'completed');assert.equal(job.result.inputSHA256,cloud.sha256);assert.ok(job.result.checks.checks.length);
  await page.locator('#cde-job').click();await page.locator('[data-cde-job][data-action=cancel]').waitFor();await page.locator('[data-cde-job][data-action=cancel]').click();await page.waitForFunction(()=>document.getElementById('cde-jobs').textContent.includes('已取消'));
  check('queued job executes real version-pinned BIM checks, downloads results, and cancellation persists');
  const backup=JSON.parse((await download('#cde-backup','cloud-project-backup.json')).bytes);assert.equal(backup.id,modelId);
  const peerProject={...backup,name:'另一编辑器保存的名称'},peerResponse=await context.request.put(base+'/api/cde/workspaces/'+cloud.workspace_id+'/models/'+cloud.id,{headers:{origin:base},data:{project:peerProject,expectedRevision:1}});assert.equal(peerResponse.status(),200);
  await page.locator('#cde-model-save button[type=submit]').click();await page.locator('#error-banner').waitFor({state:'visible'});assert.match(await page.locator('#error-banner').textContent(),/新版本|修订|覆盖/);assert.notEqual((await project()).name,peerProject.name);assert.equal(db.sqlite.prepare('SELECT revision FROM cde_models').get().revision,2);assert.equal(await page.locator('#cde-model-save [name=name]').isEnabled(),true);
  await page.locator('[data-cde-model]').first().click();await tab('cloud');await page.waitForFunction(()=>document.getElementById('cde-current').textContent.includes('已读版本 2'));assert.equal((await project()).name,peerProject.name);
  check('CDE UI refuses a stale save and retains the local document until an explicit cloud reopen');
  await page.locator('#cde-model-save button[type=submit]').click();await page.waitForFunction(()=>document.getElementById('cde-current').textContent.includes('已读版本 3'));
  await page.locator('[data-cde-history]').first().click();await page.locator('[data-cde-version][data-revision="1"]').click();await tab('cloud');assert.match(await page.locator('#cde-current').textContent(),/下次保存将创建独立/);assert.equal(db.sqlite.prepare('SELECT revision FROM cde_models').get().revision,3);
  check('cloud backup and historical restoration preserve the latest model as a separate local copy');
  await page.screenshot({path:path.join(out,'cloud-project.png'),fullPage:true});
  const other=await context.request.post(base+'/api/cde/workspaces',{headers:{origin:base},data:{name:'迟到响应隔离目标'}}),otherSpace=(await other.json()).workspace;await page.locator('#cde-refresh').click();await page.locator('[data-cde-space="'+otherSpace.id+'"]').waitFor();
  let releaseSlow,signalSlow;const slowGate=new Promise(r=>releaseSlow=r),slowReady=new Promise(r=>signalSlow=r),pattern=base+'/api/cde/workspaces/'+cloud.workspace_id+'/models/'+cloud.id;
  await page.route(pattern,async route=>{const response=await route.fetch();signalSlow();await slowGate;await route.fulfill({response});});
  const oldDocument=page.url();await page.locator('[data-cde-model]').first().click();await slowReady;
  await page.locator('#cde-member [name=userId]').fill('尚未提交的旧工作空间成员');await page.locator('[data-cde-space="'+otherSpace.id+'"]').click();await page.waitForFunction(()=>document.getElementById('cde-current').textContent.includes('迟到响应隔离目标'));assert.equal(await page.locator('#cde-member [name=userId]').inputValue(),'');releaseSlow();await page.waitForTimeout(350);assert.equal(page.url(),oldDocument);assert.match(await page.locator('#cde-current').textContent(),/迟到响应隔离目标/);assert.equal(await page.locator('[data-cde-model]').count(),0);await page.unroute(pattern);
  check('late real cloud model responses cannot reopen a different workspace or reuse old member drafts');
  await page.reload();await page.locator('[data-select-object]').first().waitFor();assert.equal((await project()).id,modelId);await noError();
  await page.setViewportSize({width:390,height:844});await tab('engineering');await engineeringTab('lifecycle');await page.waitForTimeout(400);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);await page.screenshot({path:path.join(out,'mobile-lifecycle.png'),fullPage:true});
  check('local persistence reload and mobile layout retain the completed workflow');
  assert.deepEqual(pageErrors,[]);const sourceEnd=await sourceEvidence(),sourceStable=sourceStart.sourceContentSHA256===sourceEnd.sourceContentSHA256;
  finalReport={format:'tensorarchitect-bim-workspace-browser-validation',version:JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8')).version,status:sourceStable?'passed':'source-changed-during-run',startedAt,completedAt:new Date().toISOString(),browser:browser.version(),execution:'actual-browser-and-local-persistent-service',cloudflareProductionExecution:false,liveModelExecution:false,engineeringApproved:false,checks,uncaughtErrors:pageErrors,...sourceEnd,sourceStable};
  if(record&&!sourceStable)throw new Error('Runtime sources changed during acceptance; rerun before recording release evidence.');
  await fs.writeFile(record||path.join(out,'run.json'),JSON.stringify(finalReport,null,2)+'\n');console.log(JSON.stringify({status:finalReport.status,checks:checks.length,record}));
}catch(error){await page.screenshot({path:path.join(out,'failure.png'),fullPage:true}).catch(()=>{});await fs.writeFile(path.join(out,'failure.json'),JSON.stringify({message:error.message,checks,pageErrors,errorBanner:await page.locator('#error-banner').textContent().catch(()=>null)},null,2));throw error;}
finally{await browser.close();await new Promise(r=>server.close(r));db.close();await bucket.destroy();}
