/** Read-only browser acceptance of the shipped Agent service diagnostics.
 * No model requests, goals, cloud projects, saved modules or history writes.
 * A declared unconfigured runtime is verified as unavailable, never as executed.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const args=process.argv.slice(2),option=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
const origin=new URL(option('--origin','https://tensorarchitect.cxs503.workers.dev')).origin;
const expectedVersion=option('--version'),expectedSource=option('--source');
const expectedRuntime=option('--runtime','unconfigured');
if(!expectedVersion||!expectedSource||!['unconfigured','passed'].includes(expectedRuntime))throw new Error('Provide --version, --source and --runtime unconfigured|passed.');
const entry=process.env.ARCHITECT_PLAYWRIGHT_ENTRY;
if(!entry)throw new Error('Set ARCHITECT_PLAYWRIGHT_ENTRY to the installed Playwright entry.');
const {chromium}=await import(pathToFileURL(entry).href);
const output=path.resolve(option('--output','artifacts/agent-runtime-live-validation.json'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const report={format:'tensorarchitect-agent-runtime-live-validation',schemaVersion:1,startedAt:new Date().toISOString(),origin,
  expectedVersion,expectedSource,expectedRuntime,scope:'Actual remote Chromium; public synthetic local draft; read-only HTTP and fixed runtime diagnostic only.',
  modelInvoked:false,productionHistoryWrites:false,runtimeExecuted:false,engineeringApproved:false,checks:[],blockedMutations:[],pageErrors:[]};
const check=(name,details={})=>report.checks.push({name,status:'passed',...details});
const launch={headless:true,...(process.env.ARCHITECT_CHROMIUM_PATH?{executablePath:process.env.ARCHITECT_CHROMIUM_PATH}:{}),args:['--no-sandbox']};
if(process.env.HTTPS_PROXY){const proxy=new URL(process.env.HTTPS_PROXY);launch.proxy={server:proxy.protocol+'//'+proxy.host};if(proxy.username)launch.proxy.username=decodeURIComponent(proxy.username);if(proxy.password)launch.proxy.password=decodeURIComponent(proxy.password);}
let browser;
try{
  browser=await chromium.launch(launch);
  const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});
  await context.route('**/*',async route=>{
    const request=route.request();
    if(!['GET','HEAD'].includes(request.method())){
      report.blockedMutations.push({method:request.method(),path:new URL(request.url()).pathname});
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  const page=await context.newPage();
  page.on('pageerror',error=>report.pageErrors.push(error.message));
  await page.goto(origin+'/index.html#agent-commission',{waitUntil:'networkidle'});
  const build=await page.evaluate(async()=>{const response=await fetch('/build-info.json',{cache:'no-store'});if(!response.ok)throw new Error('Build identity unavailable');return response.json();});
  assert.equal(build.version,expectedVersion);assert.equal(build.sourceRevision,expectedSource);
  report.release={version:build.version,sourceRevision:build.sourceRevision,releaseId:build.releaseId,sourceContentSHA256:build.sourceContentSHA256};
  check('The public application reports the expected deployed release');
  for(const [url,local] of [['/','dist/index.html'],['/agent-ui.js','dist/agent-ui.js'],['/agent.css','dist/agent.css']]){
    const response=await context.request.get(origin+url);assert.equal(response.status(),200);
    const body=await response.body(),expected=hash(fs.readFileSync(local));assert.equal(hash(body),expected);
    check('The actual UI bytes match the reviewed local release',{path:url,sha256:expected,bytes:body.length});
  }
  const draft='公开合成界面核验：保留需求，不提交设计任务。';
  await page.locator('#agent-brief').fill(draft);
  const responsePromise=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/agent/runtime-check');
  await page.locator('#agent-runtime-check').click();
  const response=await responsePromise,probe=await response.json();
  assert.equal(probe.format,'tensorarchitect-agent-runtime-check');assert.equal(probe.status,expectedRuntime);
  assert.equal(probe.release.version,expectedVersion);assert.equal(probe.release.sourceRevision,expectedSource);
  assert.equal(probe.modelInvoked,false);assert.equal(probe.persistenceAccessed,false);
  report.runtime={status:probe.status,httpStatus:response.status(),executed:probe.executed,bindingConfigured:probe.bindingConfigured,requiredBinding:probe.requiredBinding,checks:probe.checks};
  report.runtimeExecuted=probe.executed===true;
  if(expectedRuntime==='unconfigured'){
    assert.equal(response.status(),503);assert.equal(probe.executed,false);assert.equal(probe.bindingConfigured,false);
    await page.waitForFunction(()=>document.getElementById('agent-runtime-check-message').textContent.includes('暂未接通'));
    assert.equal(await page.locator('#agent-submit').isDisabled(),true);
    check('Missing execution remains unavailable and cannot enable task submission');
  }else{
    assert.equal(response.status(),200);assert.equal(probe.executed,true);assert.ok(probe.checks.length>0&&probe.checks.every(c=>c.passed===true));
    await page.waitForFunction(()=>document.getElementById('agent-runtime-check-message').textContent.includes('核验通过'));
    check('Actual fixed isolated execution succeeds with explicit check receipts');
  }
  assert.equal(await page.locator('a[href*="design-production.html"]').filter({hasText:'使用现有专业工具'}).count(),1);
  assert.equal(await page.locator('#agent-brief').inputValue(),draft);
  check('Professional tools remain accessible and the local input is preserved');
  await page.waitForFunction(()=>!document.getElementById('agent-runtime-check').disabled);
  const navigationHrefs=['/index.html','/project-intake.html','/bim.html','/design-production.html','/design-production.html#production-review','/design-production.html#production-delivery'];
  for(const width of [1440,768,390,320]){
    await page.setViewportSize({width,height:width<768?844:1000});
    const size=await page.evaluate(()=>({width:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth}));
    assert.ok(size.scrollWidth<=size.width+1,JSON.stringify(size));
    assert.equal(await page.locator('.project-area-nav').isVisible(),true);
    assert.equal(await page.locator('#agent-runtime-check').isVisible(),true);
    const navigation=await page.locator('.project-area-nav a').evaluateAll(elements=>elements.map(element=>{
      const box=element.getBoundingClientRect();
      return {href:element.getAttribute('href'),label:element.textContent.trim(),left:box.left,right:box.right,width:box.width,height:box.height,tabIndex:element.tabIndex,disabled:Boolean(element.disabled),visibility:getComputedStyle(element).visibility};
    }));
    assert.deepEqual(navigation.map(link=>{const url=new URL(link.href,origin);return url.pathname+url.hash;}),navigationHrefs);
    const controls=await page.locator('.home-main .toolbar-actions .button').evaluateAll(elements=>elements.map(element=>{
      const box=element.getBoundingClientRect();
      return {label:element.textContent.trim(),left:box.left,right:box.right,width:box.width,height:box.height,tabIndex:element.tabIndex,disabled:Boolean(element.disabled),visibility:getComputedStyle(element).visibility};
    }));
    assert.equal(controls.length,5);
    for(const target of [...navigation,...controls]){
      assert.ok(target.width>0&&target.height>=44-0.5&&target.left>=-1&&target.right<=size.width+1&&target.tabIndex>=0&&target.disabled!==true&&target.visibility==='visible',JSON.stringify({width,target}));
    }
    check(`The home page, all six project-area navigation links and five controls fit a ${width}px viewport`,{...size,navigation,controls});
  }
  await page.reload({waitUntil:'networkidle'});assert.equal(await page.locator('#agent-brief').inputValue(),draft);
  check('Reload restores the local draft without creating a remote task');
  assert.deepEqual(report.blockedMutations,[]);assert.deepEqual(report.pageErrors,[]);
  check('No browser exception or attempted production write occurred');
  report.status='passed';
}catch(error){report.status='failed';report.error={name:error.name,message:error.message};process.exitCode=1;}
finally{
  report.finishedAt=new Date().toISOString();
  report.sourceHashes=Object.fromEntries(['scripts/validate-agent-runtime-live.mjs','dist/index.html','dist/agent-ui.js','dist/agent.css','dist/project-shell.js','dist/project-shell.css'].map(p=>[p,hash(fs.readFileSync(p))]));
  fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
  await browser?.close();console.log(JSON.stringify({status:report.status,checks:report.checks.length,runtime:report.runtime,report:output,error:report.error}));
}
