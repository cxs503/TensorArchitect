/** Disposable staging cloud-workspace UI acceptance. This script rejects the production host.
 * node tests/manual/production-cloud-staging-browser.mjs NEW_OUTPUT_DIRECTORY HTTPS_ORIGIN DEPLOYMENT_MANIFEST --allow-isolated-synthetic-cloud-writes
 * Creates one public synthetic test workspace and three immutable input revisions.
 * No private input, model call, deployment credential, cookie value or trace is stored.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const [outputArgument,originArgument,manifestArgument,authorization,...extra]=process.argv.slice(2);
if(!outputArgument||!originArgument||!manifestArgument||authorization!=='--allow-isolated-synthetic-cloud-writes'||extra.length)throw new Error('Explicit --allow-isolated-synthetic-cloud-writes and output/origin/manifest are required');
const target=new URL(originArgument);
if(target.protocol!=='https:'||target.origin!=='https://tensorarchitect-cloud-qa-5902cfa-20261208.cxs503.workers.dev'||target.username||target.password||target.pathname!=='/'||target.search||target.hash)throw new Error('Expected the dedicated disposable QA Worker; production hosts are rejected');
const origin=target.origin,base='/api/production-workspaces',out=path.resolve(outputArgument),sha=b=>createHash('sha256').update(b).digest('hex');
const manifestBytes=fs.readFileSync(manifestArgument),manifest=JSON.parse(manifestBytes);
assert.equal(manifest.deploymentProfile,'public');assert.equal(manifest.format,'tensorarchitect-cloudflare-deployment');
const assets=new Map(manifest.assets.map(a=>[a.route,a]));
const importModule=specifier=>import(path.isAbsolute(specifier)?pathToFileURL(specifier).href:specifier);
const {chromium}=await importModule(process.env.PLAYWRIGHT_MODULE??'playwright');
const launch={headless:true};
if(process.env.CHROMIUM_EXECUTABLE_PATH)launch.executablePath=path.resolve(process.env.CHROMIUM_EXECUTABLE_PATH);
else if(process.env.CHROMIUM_MODULE){const m=await importModule(process.env.CHROMIUM_MODULE),bin=m.default??m;launch.executablePath=await bin.executablePath();launch.args=bin.args.filter(arg=>!['--single-process','--allow-running-insecure-content','--disable-site-isolation-trials','--disable-web-security'].includes(arg)&&!arg.startsWith('--disable-features=')&&!arg.startsWith('--enable-features='));}
if(process.env.LIVE_QA_PROXY_URL){const proxy=new URL(process.env.LIVE_QA_PROXY_URL);if(!['http:','https:'].includes(proxy.protocol)||proxy.username||proxy.password||proxy.pathname!=='/'||proxy.search||proxy.hash)throw new Error('LIVE_QA_PROXY_URL must be a credential-free HTTP(S) proxy origin');launch.proxy={server:proxy.origin};}
fs.mkdirSync(out,{recursive:false});
const report={format:'tensorarchitect-disposable-staging-cloud-browser-validation',targetEnvironment:'disposable-staging',productionDataAccessed:false,cleanup:'Operator audits then deletes the dedicated temporary Worker and entire temporary D1 database. This harness preserves immutable rows and never deletes production data.',schemaVersion:1,attempt:2,previousIsolatedAttempt:{id:'production-32ea1c6b106cce8fadb1f57f30ae7450',revision:1,status:'failed-cdp-response-body-capture',persistenceConfirmedBy:'operator-readonly-D1-audit'},startedAt:new Date().toISOString(),origin,scope:'Actual isolated staging Worker and new temporary D1 with public synthetic inputs in fresh anonymous sessions. Production compiled source and assets are unchanged, but the host, database and session secret are independent and disposable. One workspace and three immutable revisions remain for operator read-only auditing before complete temporary resource deletion. No production request, inference or private client project.',expectedRelease:manifest.release,deploymentManifestSHA256:sha(manifestBytes),reproductionScriptSHA256:sha(fs.readFileSync(new URL(import.meta.url))),checks:[],errors:[],requests:[],remoteSourceHashes:{},records:[]};
const pass=(name,detail={})=>report.checks.push({name,status:'passed',...detail});
const responses=[],sensitiveValues=new Set();
const redact=text=>{for(const value of sensitiveValues)if(value)text=text.replaceAll(value,'[visitor credential omitted]');return text;};
function canonical(v){if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';return JSON.stringify(v);}
function checkRecord(r){assert.match(r.id,/^production-[a-f0-9]{32}$/);assert.equal(r.synthetic,true);const text=canonical(r.workspace);assert.equal(r.bytes,Buffer.byteLength(text));assert.equal(r.sha256,sha(text));assert.equal('report' in r.workspace,false);assert.equal('readyForConstruction' in r.workspace,false);return{id:r.id,revision:r.revision,bytes:r.bytes,sha256:r.sha256,synthetic:r.synthetic};}
async function setup(context){
 assert.deepEqual(await context.cookies(),[]);
 await context.route('**/*',route=>{const r=route.request(),u=new URL(r.url());if(u.origin!==origin||!(['GET','HEAD'].includes(r.method())||['POST','PUT'].includes(r.method())&&/^\/api\/production-workspaces(?:\/production-[a-f0-9]{32})?$/.test(u.pathname))){report.errors.push('Blocked unexpected '+r.method()+' '+u.origin+u.pathname);return route.abort();}report.requests.push({method:r.method(),path:u.pathname});return route.continue();});
 context.on('response',r=>{const u=new URL(r.url()),a=assets.get(u.pathname);if(!a)return;responses.push((async()=>{try{const b=await r.body();assert.equal(r.status(),200);assert.equal(b.length,a.bytes);assert.equal(sha(b),a.sha256,u.pathname);report.remoteSourceHashes[u.pathname]=a.sha256;}catch(e){report.errors.push(e.message);}})());});
}
async function build(context){const r=await context.request.get(origin+'/build-info.json?cloud-live='+Date.now(),{headers:{'Cache-Control':'no-cache'}});assert.equal(r.status(),200);const bytes=await r.body(),expected=assets.get('/build-info.json');assert.equal(sha(bytes),expected.sha256);const b=JSON.parse(bytes);assert.equal(b.version,manifest.release.applicationVersion);assert.equal(b.releaseId,manifest.release.releaseId);assert.equal(b.sourceContentSHA256,manifest.release.sourceContentSHA256);return{version:b.version,releaseId:b.releaseId,sourceContentSHA256:b.sourceContentSHA256};}
async function api(context,suffix,{method='GET',body,headers={}}={}){assert.ok(/^\/(?:production-[a-f0-9]{32}(?:\/revisions(?:\/[1-9]\d*)?)?|status)?$/.test('/'+suffix.replace(/^\//,'')));const r=await context.request.fetch(origin+base+suffix,{method,headers:{origin,...headers,...(body?{'content-type':'application/json'}:{})},...(body?{data:body}:{})});return{status:r.status(),data:await r.json()};}
const idle=page=>page.waitForFunction(()=>document.getElementById('production-cloud-status').textContent.includes('云端可用')&&!document.getElementById('production-cloud-refresh').disabled);
const editVoltage=async(page,value)=>{const task=page.locator('[data-task]').filter({has:page.locator('small',{hasText:'electrical.distribution-tree'})});const details=task.locator('details').filter({has:page.getByText('参数表单',{exact:true})});if(await details.getAttribute('open')===null)await details.locator('summary').click();await task.locator('[data-input-path=\'["source","voltageV"]\']').fill(String(value));};
const voltage=page=>page.locator('[data-task]').filter({has:page.locator('small',{hasText:'electrical.distribution-tree'})}).locator('[data-input-path=\'["source","voltageV"]\']').inputValue();
const exchange=async(page,method,suffix,button)=>{const pending=page.waitForResponse(r=>new URL(r.url()).pathname===base+suffix&&r.request().method()===method);await page.locator(button).click();const r=await pending,status=r.status(),submitted=method==='GET'?null:r.request().postDataJSON();if(status<200||status>=300)return{status,data:null,submitted};await idle(page);assert.equal(await page.locator('#production-error').isVisible(),false,await page.locator('#production-error').textContent());const id=await page.locator('#production-cloud-list').inputValue();assert.match(id,/^production-[a-f0-9]{32}$/);const observed=await api(page.context(),method==='POST'?'/'+id:suffix);assert.equal(observed.status,200);if(submitted?.workspace)assert.equal(canonical(observed.data.record.workspace),canonical(submitted.workspace),'The independent same-session GET must equal the submitted inputs');return{status,data:observed.data,submitted};};
let browser;
try{
 browser=await chromium.launch(launch);report.browser=browser.version();
 const a=await browser.newContext({viewport:{width:1480,height:1000}}),b=await browser.newContext({viewport:{width:1480,height:1000}});
 await setup(a);await setup(b);
 const page=await a.newPage(),other=await b.newPage();page.setDefaultTimeout(60000);other.setDefaultTimeout(60000);
 for(const p of [page,other]){p.on('pageerror',e=>report.errors.push(e.message));p.on('crash',()=>report.errors.push('renderer crashed'));const r=await p.goto(origin+'/design-production.html');assert.equal(r.status(),200);await p.waitForFunction(()=>document.querySelectorAll('.production-tool').length===21);await idle(p);}
 report.initialBuild=await build(a);
 const cookiesA=await a.cookies(),cookiesB=await b.cookies(),ca=cookiesA.find(c=>c.name==='__Host-tensorarchitect-visitor'),cb=cookiesB.find(c=>c.name==='__Host-tensorarchitect-visitor');assert.ok(ca&&cb);sensitiveValues.add(ca.value);sensitiveValues.add(cb.value);assert.notEqual(ca.value,cb.value);for(const cookie of [ca,cb]){assert.equal(cookie.httpOnly,true);assert.equal(cookie.secure,true);assert.equal(cookie.sameSite,'Lax');assert.equal(cookie.path,'/');}
 assert.equal(await page.locator('#production-cloud-list option:not([value=""])').count(),0);assert.equal(await other.locator('#production-cloud-list option:not([value=""])').count(),0);
 pass('Two fresh anonymous visitors open the exact deployed release and see separate empty cloud lists',{build:report.initialBuild,cookieValuesRecorded:false});
 await page.locator('#production-example').click();await page.waitForFunction(()=>document.querySelectorAll('[data-task]').length===18);assert.ok(await page.locator('#production-synthetic').isVisible());
 await page.locator('[data-basis-task]').first().fill('PUBLIC SYNTHETIC ISOLATED QA attempt 2; previous attempt stopped during CDP response capture');
 await page.locator('#production-run').click();await page.waitForFunction(()=>!document.getElementById('production-export').disabled);assert.equal(await page.locator('.production-result').count(),18);
 const first=await exchange(page,'POST','','#production-cloud-save-copy');assert.equal(first.status,201);const r1=first.data.record;assert.equal(r1.revision,1);report.records.push(checkRecord(r1));assert.equal(first.submitted.synthetic,true);assert.match(r1.name,/合成/);await idle(page);assert.equal(await page.locator('#production-cloud-list').inputValue(),r1.id);assert.ok(await page.locator('#production-export').isEnabled());
 pass('Explicit UI save creates one real owner-scoped synthetic D1 snapshot, validates its SHA and keeps still-current computed results',{record:report.records[0]});
 await editVoltage(page,415);assert.ok(await page.locator('#production-export').isDisabled());assert.equal(await page.locator('.production-result').count(),0);
 const second=await exchange(page,'PUT','/'+r1.id,'#production-cloud-save');assert.equal(second.status,200);assert.equal(second.submitted.expectedRevision,1);const r2=second.data.record;assert.equal(r2.revision,2);assert.equal(r2.workspace.tasks.find(t=>t.toolId==='electrical.distribution-tree').input.source.voltageV,415);report.records.push(checkRecord(r2));await idle(page);
 pass('Changed electrical input revokes prior report and appends real revision 2 through compare-and-swap',{record:report.records[1]});
 await other.locator('#production-cloud-refresh').click();await idle(other);assert.equal(await other.locator('#production-cloud-list option:not([value=""])').count(),0);
 const ownerIdPart=ca.value.split('.')[1];assert.match(ownerIdPart,/^[a-f0-9]{64}$/);const forgedOwner='public-visitor:'+ownerIdPart;sensitiveValues.add(forgedOwner);
 for(const suffix of ['/'+r1.id,'/'+r1.id+'/revisions','/'+r1.id+'/revisions/1']){assert.equal((await api(b,suffix)).status,404);assert.equal((await api(b,suffix,{headers:{'oai-authenticated-user-id':forgedOwner}})).status,404);}
 const otherWrite=await api(b,'/'+r1.id,{method:'PUT',body:{workspace:r1.workspace,expectedRevision:2,synthetic:true}});assert.equal(otherWrite.status,404);
 pass('Second visitor cannot list, read history, read contents or overwrite the first visitor workspace, including forged owner-header attempts');
 const losing=structuredClone(r2.workspace);losing.name='公共合成验收：该冲突输入不得覆盖';
 const stale=await api(a,'/'+r1.id,{method:'PUT',body:{workspace:losing,expectedRevision:1,synthetic:true}});assert.equal(stale.status,409);assert.equal(stale.data.error.code,'REVISION_CONFLICT');assert.equal(stale.data.current.revision,2);assert.equal('workspace' in stale.data.current,false);
 const head=await api(a,'/'+r1.id);assert.equal(head.status,200);assert.equal(head.data.record.sha256,r2.sha256);assert.equal(head.data.record.name,r2.name);
 pass('A stale writer receives 409 and cannot change current revision 2 or its input digest');
 await page.locator('#production-run').click();await page.waitForFunction(()=>!document.getElementById('production-export').disabled);assert.equal(await page.locator('.production-result').count(),18);
 pass('Revision 2 is recalculated before historical loading, so result invalidation is tested against existing live results');
 await page.locator('#production-cloud-revisions').selectOption('1');
 const old=await exchange(page,'GET','/'+r1.id+'/revisions/1','#production-cloud-load-revision');assert.equal(old.status,200);await idle(page);assert.equal(await voltage(page),'400');assert.ok(await page.locator('#production-synthetic').isVisible());assert.ok(await page.locator('#production-export').isDisabled());assert.equal(await page.locator('.production-result').count(),0);assert.match(await page.locator('#production-cloud-current').textContent(),/本机载入第 1 版/);
 const restored=await exchange(page,'PUT','/'+r1.id,'#production-cloud-save');assert.equal(restored.status,200);assert.equal(restored.submitted.expectedRevision,2);const r3=restored.data.record;assert.equal(r3.revision,3);assert.equal(r3.sha256,r1.sha256);report.records.push(checkRecord(r3));await idle(page);
 const history=await api(a,'/'+r1.id+'/revisions');assert.deepEqual(history.data.revisions.map(r=>r.revision),[3,2,1]);assert.equal((await api(a,'/'+r1.id+'/revisions/2')).data.record.sha256,r2.sha256);
 pass('Historical UI restore clears calculation output and appends revision 3 while immutable revisions 1 and 2 remain unchanged',{record:report.records[2]});
 await page.reload();await idle(page);assert.equal(await page.locator('[data-task]').count(),0);await page.locator('#production-cloud-list').selectOption(r1.id);await idle(page);const reloaded=await exchange(page,'GET','/'+r1.id,'#production-cloud-load');assert.equal(reloaded.status,200);await idle(page);assert.equal(await page.locator('[data-task]').count(),18);assert.equal(await voltage(page),'400');assert.equal(await page.locator('.production-result').count(),0);assert.ok(await page.locator('#production-export').isDisabled());assert.ok(await page.locator('#production-synthetic').isVisible());
 pass('A full page reload retrieves D1 inputs through the existing visitor cookie and never restores prior calculation approval or results');
 const noCookie=await browser.newContext();const payload={workspace:r1.workspace,requestId:'synthetic-rejected-'+Date.now(),synthetic:true};
 assert.equal((await api(noCookie,'',{method:'POST',body:payload})).status,401);await noCookie.close();
 assert.equal((await api(a,'',{method:'POST',body:payload,headers:{origin:'https://cross-origin.invalid'}})).status,403);
 assert.equal((await api(a,'')).data.workspaces.length,1);assert.equal((await api(b,'')).data.workspaces.length,0);
 pass('Unauthenticated and cross-origin writes are rejected; only the one intended test workspace exists');
 await page.screenshot({path:path.join(out,'cloud-desktop.png')});await page.setViewportSize({width:390,height:844});await page.evaluate(()=>scrollTo(0,document.getElementById('production-cloud-heading').getBoundingClientRect().top+scrollY-30));const size=await page.evaluate(()=>({scrollWidth:document.documentElement.scrollWidth,viewportWidth:innerWidth}));assert.ok(size.scrollWidth<=size.viewportWidth,JSON.stringify(size));await page.screenshot({path:path.join(out,'cloud-mobile.png')});
 pass('Cloud lists, revision controls and loaded real inputs fit a 390px viewport',size);
 await page.waitForLoadState('networkidle');await other.waitForLoadState('networkidle');await Promise.all(responses);report.finalBuild=await build(a);assert.deepEqual(report.finalBuild,report.initialBuild);assert.deepEqual(report.errors,[]);
 pass('No uncaught browser error or inference occurred and requested live static bodies matched the selected release manifest',{sourceFileCount:Object.keys(report.remoteSourceHashes).length});
 report.status='passed';report.retainedSyntheticRecords={workspaces:1,revisions:3,id:r1.id};
}catch(error){report.status='failed';report.failure=error.stack;process.exitCode=1;}
finally{report.finishedAt=new Date().toISOString();if(browser)for(const context of browser.contexts()){try{for(const cookie of await context.cookies())sensitiveValues.add(cookie.value);}catch{}}fs.writeFileSync(path.join(out,'checks.json'),redact(JSON.stringify(report,null,2))+'\n');if(report.status==='failed')console.error(redact(report.failure??'Browser acceptance failed'));if(browser)await browser.close();console.log(JSON.stringify({status:report.status,checks:report.checks.length,report:path.join(out,'checks.json'),retainedSyntheticRecords:report.retainedSyntheticRecords}));}
