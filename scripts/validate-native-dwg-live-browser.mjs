#!/usr/bin/env node
/** Production-origin acceptance: only same-origin GETs and client-side public synthetic data. */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(root,'artifacts/native-dwg-wasm');
fs.mkdirSync(out,{recursive:true});
const origin='https://tensorarchitect.cxs503.workers.dev';
const expectedVersion=process.env.NATIVE_DWG_EXPECTED_VERSION??'0.19.1';
const expectedRevision=process.env.NATIVE_DWG_EXPECTED_REVISION;
if(!/^[a-f0-9]{40}$/.test(expectedRevision??''))throw new Error('Provide the exact deployed NATIVE_DWG_EXPECTED_REVISION before live acceptance');
const pin=JSON.parse(fs.readFileSync(path.join(root,'native/native-dwg-runtime.json'),'utf8'));
if(pin.status!=='validated'||pin.sourceCommit!=='7e8ca3f6ac3eba20d012a291a812ec2bfb353156')throw new Error('Unexpected native runtime pin');
const {chromium}=await import(pathToFileURL(process.env.NATIVE_PLAYWRIGHT_ENTRY).href);
const launch={headless:true};
if(process.env.NATIVE_CHROMIUM_MODULE){
 const {default:runtime}=await import(pathToFileURL(process.env.NATIVE_CHROMIUM_MODULE).href);
 launch.executablePath=await runtime.executablePath();
 launch.args=runtime.args.filter(arg=>!/^--(?:disable-web-security|allow-running-insecure-content|disable-site-isolation-trials|single-process|disable-features|enable-features)(?:=|$)/.test(arg));
}
if(process.env.HTTPS_PROXY){
 const proxy=new URL(process.env.HTTPS_PROXY);
 launch.proxy={server:proxy.protocol+'//'+proxy.host};
 if(proxy.username)launch.proxy.username=decodeURIComponent(proxy.username);
 if(proxy.password)launch.proxy.password=decodeURIComponent(proxy.password);
}
const browser=await chromium.launch(launch);
const startedAt=Date.now();
const checks=[],errors=[],requests=[],downloads=[],headers=[],failedRequests=[],networkSizes=[],pendingNetworkSizes=[];
let page,context,fatal=null,identity=null,generation=null,assetRecords=null,progressTimer=null;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const check=(name,passed,details)=>{
 checks.push({name,passed:Boolean(passed),...(details===undefined?{}:{details})});
 if(!passed)throw new Error(name+' failed');
 console.log(JSON.stringify({gate:name,passed:true}));
};
async function saveDownload(item,name){
 const file=path.join(out,name);await item.saveAs(file);
 const bytes=fs.readFileSync(file);
 check(name+'DownloadedActualBytes',bytes.length>100);
 downloads.push({name,bytes:bytes.length,sha256:digest(bytes),suggestedFilename:item.suggestedFilename()});
 return bytes;
}
async function download(name){
 const event=page.waitForEvent('download',{timeout:30000});
 await page.locator('#download').click();
 return saveDownload(await event,name);
}
try{
 context=await browser.newContext({viewport:{width:1280,height:900},acceptDownloads:true,serviceWorkers:'block'});
 context.on('request',request=>requests.push({url:request.url(),method:request.method()}));
 context.on('requestfailed',request=>failedRequests.push({url:request.url(),reason:request.failure()?.errorText??'unknown'}));
 context.on('requestfinished',request=>{
  if(new URL(request.url()).pathname.startsWith('/vendor/native-dwg/'))pendingNetworkSizes.push(request.sizes().then(sizes=>networkSizes.push({url:request.url(),...sizes})).catch(()=>{}));
 });
 context.on('response',response=>{
  const pathname=new URL(response.url()).pathname;
  if(pathname==='/native-dwg.html'||pathname==='/native-dwg-worker.js')headers.push({path:pathname,status:response.status(),csp:response.headers()['content-security-policy']??null,contentType:response.headers()['content-type']??null});
 });
 // Observe real requests without routing or response substitution. Browser HTTP
 // caching remains active for the 58 sequential 10 MiB WASM worker loads.
 // The accepted page/code below only imports public modules, fetches static
 // fixtures, invokes local conversion, and downloads Blob URLs.

 page=await context.newPage();
 page.on('pageerror',error=>errors.push(String(error)));
 const main=await page.goto(origin+'/native-dwg.html',{waitUntil:'domcontentloaded',timeout:45000});
 check('productionNativePageHTTP200',main?.status()===200);
 identity=await page.evaluate(async()=>{
  const buildResponse=await fetch('/build-info.json',{cache:'no-store'});
  const statusResponse=await fetch('/api/agent/status',{cache:'no-store'});
  if(!buildResponse.ok||!statusResponse.ok)throw new Error('Cannot read release identity');
  const b=await buildResponse.json(),s=await statusResponse.json();
  return {version:b.version,releaseId:b.releaseId,sourceRevision:b.sourceRevision,sourceContentSHA256:b.sourceContentSHA256,workerVersion:s.release?.version,workerSourceRevision:s.release?.sourceRevision,workerKernelSHA256:s.release?.kernelSHA256};
 });
 check('actualDeployedVersionAndSourceRevision',identity.version===expectedVersion&&identity.sourceRevision===expectedRevision&&identity.workerSourceRevision===expectedRevision&&identity.workerVersion===expectedVersion,identity);
 const policy=main.headers()['content-security-policy']??'';
 check('productionNativePageCSPAllowsOnlyExplicitWasm',policy.includes("'wasm-unsafe-eval'")&&!policy.includes("'unsafe-eval'")&&policy.includes("worker-src 'self'")&&!policy.includes('*'),{csp:policy});
 await page.waitForFunction(()=>document.getElementById('engine-status')?.textContent==='浏览器引擎已就绪',undefined,{timeout:45000});
 check('actualEngineManifestAvailable',true);
 assetRecords=await page.evaluate(async pinned=>{
  const records=[];
  for(const file of pinned){
   const response=await fetch('/vendor/native-dwg/'+file.name);
   if(!response.ok)throw new Error('Missing runtime asset '+file.name);
   const bytes=await response.arrayBuffer();
   const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
   records.push({name:file.name,bytes:bytes.byteLength,sha256:sha,contentType:response.headers.get('content-type'),passed:bytes.byteLength===file.bytes&&sha===file.sha256});
  }
  return records;
 },pin.files);
 check('allFiveDeployedRuntimeAssetsMatchValidatedPin',assetRecords.length===5&&assetRecords.every(a=>a.passed));
 // Use the actual deployed public fixture and generator, entirely inside this browser.
 const productionEvent=page.waitForEvent('download',{timeout:60000});
 generation=await page.evaluate(async()=>{
  const {createProductionDelivery}=await import('/core/design-production.js');
  const response=await fetch('/examples/design-production-workspace.json');
  if(!response.ok)throw new Error('Missing public synthetic production fixture');
  const fixture=await response.json();
  const delivery=await createProductionDelivery(fixture,{createdAt:'2026-12-08T00:00:00Z'});
  const link=document.createElement('a'),url=URL.createObjectURL(new Blob([delivery.bytes],{type:'application/zip'}));
  link.href=url;link.download='public-production-input.zip';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
  return {drawingCount:delivery.manifest.drawingCount,zipSHA256:delivery.zipSHA256,bytes:delivery.bytes.length,workspaceSHA256:delivery.manifest.workspaceSHA256,engineeringApproved:delivery.manifest.engineeringApproved};
 });
 const productionBytes=await saveDownload(await productionEvent,'production-input.zip');
 check('liveGeneratorProduced58PublicSheets',generation.drawingCount===58&&generation.bytes===productionBytes.length&&generation.zipSHA256===digest(productionBytes)&&generation.engineeringApproved===false,generation);
 const source=await page.evaluate(async()=>{
  const {createNativeDwgExample}=await import('/core/native-dwg.js');
  return Array.from(createNativeDwgExample().bytes);
 });
 fs.writeFileSync(path.join(out,'browser-example.source.dxf'),Buffer.from(source));
 await page.locator('#load-example').click();await page.locator('#convert').click();
 await page.waitForFunction(()=>document.getElementById('run-status').textContent.startsWith('处理完成'),undefined,{timeout:90000});
 check('actualFourEntityWasmConversionAndReadback',await page.locator('#results td:nth-child(2)').textContent()==='已通过');
 await download('browser-native-dwg.zip');
 await page.locator('#dwg-input').setInputFiles(path.join(out,'production-input.zip'));
 await page.waitForFunction(()=>document.getElementById('input-summary').textContent.includes('选中 58 张生产 DXF'),undefined,{timeout:45000});
 check('productionZipAll58IndexedDrawingsAccepted',!await page.locator('#convert').isDisabled());
 await page.locator('#convert').click();
 progressTimer=setInterval(()=>page.locator('#results td:nth-child(2)').allTextContents().then(states=>console.log(JSON.stringify({progress:'production-browser-conversion',passed:states.filter(s=>s==='已通过').length,total:states.length,elapsedSeconds:Math.round((Date.now()-startedAt)/1000)}))).catch(()=>{}),20000);
 await page.waitForFunction(()=>document.getElementById('run-status').textContent.startsWith('处理完成'),undefined,{timeout:900000});
 clearInterval(progressTimer);progressTimer=null;
 const states=await page.locator('#results td:nth-child(2)').allTextContents();
 check('actualProductionBrowser58SheetBatchConversionAndReadback',states.length===58&&states.every(s=>s==='已通过'));
 await page.screenshot({path:path.join(out,'browser-batch-success.png'),fullPage:true});
 await download('browser-native-dwg-batch.zip');
 await page.locator('#dwg-input').setInputFiles([]);
 await page.locator('#dwg-input').setInputFiles(path.join(out,'production-input.zip'));
 await page.waitForFunction(()=>document.getElementById('input-summary').textContent.includes('选中 58 张生产 DXF'),undefined,{timeout:45000});
 await page.locator('#convert').click();await page.locator('#cancel').click();
 await page.waitForFunction(()=>document.getElementById('run-status').textContent.startsWith('已停止'),undefined,{timeout:15000});
 check('cancellationAccountsForEveryInput',await page.locator('#results tr').count()===58);
 check('cancelledBatchHasDownloadableReport',!await page.locator('#download').isDisabled());
 await download('browser-native-dwg-cancelled.zip');
 await page.locator('#dwg-input').setInputFiles({name:'wrong-unit.dxf',mimeType:'application/dxf',buffer:Buffer.from(Buffer.from(source).toString('utf8').replace('$INSUNITS\n70\n4','$INSUNITS\n70\n6'))});
 await page.waitForFunction(()=>document.getElementById('input-summary').textContent.includes('毫米'));
 check('wrongUnitsRejectedAndOldDownloadInvalidated',await page.locator('#convert').isDisabled()&&await page.locator('#download').isDisabled());
 await page.setViewportSize({width:390,height:844});
 check('mobileNoHorizontalOverflow',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.screenshot({path:path.join(out,'browser-mobile.png')});
 check('workerHasMatchingExplicitWasmCSP',headers.some(h=>h.path==='/native-dwg-worker.js'&&h.status===200&&h.csp?.includes("'wasm-unsafe-eval'")&&!h.csp?.includes("'unsafe-eval'")),headers.filter(h=>h.path==='/native-dwg-worker.js').slice(0,1));
 check('noBrowserPageErrors',errors.length===0);
 const endingIdentity=await page.evaluate(async()=>{
  const b=await (await fetch('/build-info.json',{cache:'no-store'})).json();
  const s=await (await fetch('/api/agent/status',{cache:'no-store'})).json();
  return {version:b.version,releaseId:b.releaseId,sourceRevision:b.sourceRevision,workerSourceRevision:s.release?.sourceRevision,workerVersion:s.release?.version};
 });
 check('sameDeploymentStillActiveAfterAll59Conversions',endingIdentity.version===expectedVersion&&endingIdentity.workerVersion===expectedVersion&&endingIdentity.sourceRevision===expectedRevision&&endingIdentity.workerSourceRevision===expectedRevision&&endingIdentity.releaseId===identity.releaseId,endingIdentity);
 check('onlySameOriginGETAndZeroProjectUpload',requests.every(r=>r.url.startsWith(origin+'/')&&r.method==='GET'));
}catch(error){
 fatal=String(error.stack??error);
 if(page)await page.screenshot({path:path.join(out,'browser-failure.png'),fullPage:true}).catch(()=>{});
}finally{
 if(progressTimer)clearInterval(progressTimer);
 await Promise.allSettled(pendingNetworkSizes);
 const report={format:'tensorarchitect-native-dwg-live-browser-validation',schemaVersion:1,executedAt:new Date().toISOString(),elapsedSeconds:(Date.now()-startedAt)/1000,origin,browser:await browser.version(),expectedVersion,expectedRevision,identity,scope:'real production-origin Chromium, public fixture generated by deployed production code, 59 actual browser conversions and downloads',runtimeSourceCommit:pin.sourceCommit,runtimeArchiveSHA256:pin.sha256,assetRecords,generation,checks,errors,fatal,requestCount:requests.length,uploadedProjectRequests:requests.filter(r=>r.method!=='GET').length,wasmGETRequests:requests.filter(r=>r.url===origin+'/vendor/native-dwg/native-dwg-engine.wasm').length,reportedNativeAssetResponseBodyBytes:networkSizes.reduce((sum,r)=>sum+(r.responseBodySize??0),0),networkSizes,failedRequests,headers:[...new Map(headers.map(h=>[h.path, h])).values()],downloads,engineeringApproved:false,cadApplicationVisualReview:'not-run'};
 fs.writeFileSync(path.join(out,'browser-validation.json'),JSON.stringify(report,null,2)+'\n');
 fs.writeFileSync(path.join(out,'browser-requests.json'),JSON.stringify(requests,null,2)+'\n');
 console.log(JSON.stringify({format:report.format,checks:checks.length,passed:checks.filter(c=>c.passed).length,fatal,identity,downloads,uploadedProjectRequests:report.uploadedProjectRequests}));
 await browser.close();
}
if(fatal||checks.some(c=>!c.passed))throw new Error(fatal??'A live browser verification check failed');
