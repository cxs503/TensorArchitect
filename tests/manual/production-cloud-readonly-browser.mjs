/** Real production cloud availability only. All remote write requests are blocked.
 * node production-cloud-readonly-browser.mjs NEW_OUTPUT_DIRECTORY HTTPS_ORIGIN DEPLOYMENT_MANIFEST
 * This does not prove persistence, record isolation, CAS, or historical restore.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const [outputArgument,originArgument,manifestArgument,...extra]=process.argv.slice(2);
assert.ok(outputArgument&&originArgument&&manifestArgument&&!extra.length);
const target=new URL(originArgument);
assert.equal(target.origin,'https://tensorarchitect.cxs503.workers.dev');assert.equal(target.protocol,'https:');assert.equal(target.pathname,'/');assert.ok(!target.username&&!target.password&&!target.search&&!target.hash);
const origin=target.origin,out=path.resolve(outputArgument),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const manifestBytes=fs.readFileSync(manifestArgument),manifest=JSON.parse(manifestBytes),assets=new Map(manifest.assets.map(a=>[a.route,a]));
assert.equal(manifest.format,'tensorarchitect-cloudflare-deployment');assert.equal(manifest.deploymentProfile,'public');
if(process.env.EXPECTED_DEPLOYMENT_MANIFEST_SHA256)assert.equal(sha(manifestBytes),process.env.EXPECTED_DEPLOYMENT_MANIFEST_SHA256);
const importModule=specifier=>import(path.isAbsolute(specifier)?pathToFileURL(specifier).href:specifier);
const {chromium}=await importModule(process.env.PLAYWRIGHT_MODULE??'playwright');
const launch={headless:true};
if(process.env.CHROMIUM_EXECUTABLE_PATH)launch.executablePath=path.resolve(process.env.CHROMIUM_EXECUTABLE_PATH);
else if(process.env.CHROMIUM_MODULE){const m=await importModule(process.env.CHROMIUM_MODULE),bin=m.default??m;launch.executablePath=await bin.executablePath();launch.args=bin.args.filter(arg=>!['--single-process','--allow-running-insecure-content','--disable-site-isolation-trials','--disable-web-security'].includes(arg)&&!arg.startsWith('--disable-features=')&&!arg.startsWith('--enable-features='));}
if(process.env.LIVE_QA_PROXY_URL){const proxy=new URL(process.env.LIVE_QA_PROXY_URL);assert.ok(['http:','https:'].includes(proxy.protocol)&&!proxy.username&&!proxy.password&&proxy.pathname==='/'&&!proxy.search&&!proxy.hash);launch.proxy={server:proxy.origin};}
fs.mkdirSync(out,{recursive:false});
const report={format:'tensorarchitect-production-cloud-readonly-availability',schemaVersion:1,startedAt:new Date().toISOString(),origin,expectedRelease:manifest.release,deploymentManifestSHA256:sha(manifestBytes),reproductionScriptSHA256:sha(fs.readFileSync(new URL(import.meta.url))),scope:'Actual remote HTTPS Chromium and GET requests only. Fresh anonymous contexts; public synthetic fixture is loaded but never saved. No private project or inference. No assertion of actual cloud persistence, record isolation, conflict handling or history restore.',cloudWriteAcceptance:'not-executed-auto-review-blocked',checks:[],errors:[],requests:[],remoteSourceHashes:{}};
const sensitiveValues=new Set(),responses=[];
const redact=text=>{for(const value of sensitiveValues)if(value)text=text.replaceAll(value,'[visitor credential omitted]');return text;};
const pass=(name,details={})=>report.checks.push({name,status:'passed',...details});
const idle=page=>page.waitForFunction(()=>document.getElementById('production-cloud-status').textContent.includes('云端可用')&&!document.getElementById('production-cloud-refresh').disabled);
function verifyAsset(route,bytes,status){const a=assets.get(route);assert.ok(a,route);assert.equal(status,200);assert.equal(bytes.length,a.bytes);assert.equal(sha(bytes),a.sha256,route);report.remoteSourceHashes[route]=a.sha256;}
async function build(context){const r=await context.request.get(origin+'/build-info.json?readonly-cloud='+Date.now(),{headers:{'Cache-Control':'no-cache'}}),bytes=await r.body();verifyAsset('/build-info.json',bytes,r.status());const b=JSON.parse(bytes);assert.equal(b.version,manifest.release.applicationVersion);assert.equal(b.releaseId,manifest.release.releaseId);assert.equal(b.sourceRevision,manifest.release.sourceRevision);assert.equal(b.sourceContentSHA256,manifest.release.sourceContentSHA256);return b;}
async function prepare(context){
 assert.deepEqual(await context.cookies(),[]);
 await context.route('**/*',route=>{const req=route.request(),url=new URL(req.url());if(url.origin!==origin||!['GET','HEAD'].includes(req.method())){report.errors.push('Blocked unexpected request '+req.method()+' '+url.origin+url.pathname);return route.abort();}report.requests.push({method:req.method(),path:url.pathname});return route.continue();});
 context.on('response',response=>{const route=new URL(response.url()).pathname;if(!assets.has(route))return;responses.push((async()=>{try{verifyAsset(route,await response.body(),response.status());}catch(e){report.errors.push(e.message);}})());});
 const page=await context.newPage();page.setDefaultTimeout(60000);page.on('pageerror',e=>report.errors.push(e.message));
 const navigation=await page.goto(origin+'/design-production.html');assert.equal(navigation.status(),200);await page.waitForFunction(()=>document.querySelectorAll('.production-tool').length===21);await idle(page);return page;
}
let browser;
try{
 browser=await chromium.launch(launch);report.browser=browser.version();
 const a=await browser.newContext({viewport:{width:1480,height:1000}}),b=await browser.newContext({viewport:{width:1480,height:1000}});
 const page=await prepare(a),other=await prepare(b);report.initialBuild=await build(a);
 const ca=(await a.cookies()).find(x=>x.name==='__Host-tensorarchitect-visitor'),cb=(await b.cookies()).find(x=>x.name==='__Host-tensorarchitect-visitor');assert.ok(ca&&cb);sensitiveValues.add(ca.value);sensitiveValues.add(cb.value);assert.notEqual(ca.value,cb.value);
 pass('Two newly issued anonymous visitor sessions open the exact deployed production workbench',{build:report.initialBuild,cookieValuesRecorded:false});
 const statusResponse=await a.request.get(origin+'/api/production-workspaces/status');assert.equal(statusResponse.status(),200);const status=await statusResponse.json();assert.equal(status.configured,true);assert.equal(status.available,true);report.serviceStatus=status;
 pass('Live cloud status reports configured and available after its read-only D1 schema query',{status});
 for(const context of [a,b]){const r=await context.request.get(origin+'/api/production-workspaces');assert.equal(r.status(),200);const list=await r.json();assert.deepEqual(list.workspaces,[]);}
 pass('Both fresh sessions receive successful empty owner-scoped cloud lists',{dataIsolationProven:false});
 for(const p of [page,other]){
  assert.equal(await p.locator('#production-cloud-list option:not([value=""])').count(),0);
  assert.ok(await p.locator('#production-cloud-save-copy').isEnabled());
  for(const id of ['production-cloud-save','production-cloud-load','production-cloud-load-revision'])assert.ok(await p.locator('#'+id).isDisabled(),id);
  assert.match(await p.locator('#production-cloud-current').textContent(),/尚未关联云端/);
 }
 pass('Cloud UI is available, shows no selected saved workspace and prevents unbound save/load/history actions');
 await page.locator('#production-example').click();await page.waitForFunction(()=>document.querySelectorAll('[data-task]').length===18);await idle(page);assert.ok(await page.locator('#production-synthetic').isVisible());assert.equal(await page.locator('#production-cloud-list option:not([value=""])').count(),0);assert.match(await page.locator('#production-cloud-current').textContent(),/尚未关联云端/);
 pass('The explicit public sample loads 18 tasks and retains an unbound cloud state without automatic saving');
 await page.evaluate(()=>scrollTo(0,document.getElementById('production-cloud-heading').getBoundingClientRect().top+scrollY-30));await page.screenshot({path:path.join(out,'cloud-readonly-desktop.png')});await page.setViewportSize({width:390,height:844});await page.evaluate(()=>scrollTo(0,document.getElementById('production-cloud-heading').getBoundingClientRect().top+scrollY-30));const widths=await page.evaluate(()=>({scrollWidth:document.documentElement.scrollWidth,viewportWidth:innerWidth}));assert.ok(widths.scrollWidth<=widths.viewportWidth);await page.screenshot({path:path.join(out,'cloud-readonly-mobile.png')});
 pass('Cloud status, controls and available lists fit the 390px viewport',widths);
 await page.waitForLoadState('networkidle');await other.waitForLoadState('networkidle');await Promise.all(responses);report.finalBuild=await build(a);assert.deepEqual(report.finalBuild,report.initialBuild);assert.deepEqual(report.errors,[]);assert.ok(report.requests.every(r=>['GET','HEAD'].includes(r.method)));
 pass('All observed browser requests are reads, all requested static bodies match the release manifest and the release stayed unchanged',{sourceFileCount:Object.keys(report.remoteSourceHashes).length});
 report.status='passed';
}catch(e){report.status='failed';report.failure=e.stack;process.exitCode=1;}
finally{report.finishedAt=new Date().toISOString();if(browser)for(const context of browser.contexts()){try{for(const cookie of await context.cookies())sensitiveValues.add(cookie.value);}catch{}}fs.writeFileSync(path.join(out,'checks.json'),redact(JSON.stringify(report,null,2))+'\n');if(report.status==='failed')console.error(redact(report.failure??'Read-only availability check failed'));if(browser)await browser.close();console.log(JSON.stringify({status:report.status,checks:report.checks.length,cloudWriteAcceptance:report.cloudWriteAcceptance,report:path.join(out,'checks.json')}));}
