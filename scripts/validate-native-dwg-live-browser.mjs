#!/usr/bin/env node
/** Production-origin acceptance: only same-origin GETs and client-side public synthetic data. */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const canonical=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(canonical).join(',')+']':'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';

/** Bind this manual run to the exact frozen public deployment, not a version label alone. */
export function expectedNativeDwgLiveRelease(manifest,{version,revision,missionSHA256}){
 if(manifest?.format!=='tensorarchitect-cloudflare-deployment'||manifest.deploymentProfile!=='public')throw new Error('A public deployment manifest is required for live acceptance');
 const r=manifest.release;
 if(!r||r.applicationVersion!==version||r.sourceRevision!==revision||!/^[a-f0-9]{40}$/.test(revision??'')||!/^[a-f0-9]{64}$/.test(r.sourceContentSHA256??'')||typeof r.releaseId!=='string'||!r.releaseId)throw new Error('Expected version, revision and deployment identity must match the frozen manifest');
 if(!/^[a-f0-9]{64}$/.test(missionSHA256??''))throw new Error('Provide the exact published EXPECTED_MISSION_WORKER_SHA256 before live acceptance');
 return{version,sourceRevision:revision,releaseId:r.releaseId,sourceContentSHA256:r.sourceContentSHA256,workerVersion:version,workerSourceRevision:revision,workerKernelSHA256:missionSHA256};
}
export function nativeDwgLiveIdentityMatches(actual,expected){
 const fields=['version','sourceRevision','releaseId','sourceContentSHA256','workerVersion','workerSourceRevision','workerKernelSHA256'];
 return !!actual&&!!expected&&fields.every(key=>typeof expected[key]==='string'&&expected[key].length>0&&actual[key]===expected[key]);
}

/** This release's fixed public fixture must exercise the 100 + 3 boundary. */
export function nativeDwgLiveProductionMatches(g,bytes){
 if(!g||!Buffer.isBuffer(bytes)||!Array.isArray(g.drawingIndex)||!g.batchIndex||!Array.isArray(g.batchIndex.batches))return false;
 const b=g.batchIndex,paths=g.drawingIndex.map(row=>row.dxf),ids=g.drawingIndex.map(row=>row.id);
 return g.taskCount===26&&g.executedCount===26&&g.drawingCount===103&&g.drawingIndex.length===103&&g.bytes===bytes.length&&g.zipSHA256===sha256(bytes)&&g.engineeringApproved===false
  &&b.format==='tensorarchitect-cad-conversion-batch-index'&&b.sourceDrawingCount===103&&b.packagedDrawingCount===103&&b.unconvertibleDrawingCount===0&&Array.isArray(b.unconvertible)&&b.unconvertible.length===0&&b.allSourceDrawingsAccountedFor===true&&b.allSourceDrawingsPackaged===true
  &&b.batchCount===2&&b.batches.length===2&&b.batches.every((batch,i)=>batch.batchNumber===i+1&&batch.batchTotal===2&&batch.drawingCount===[100,3][i]&&Array.isArray(batch.dxfPaths)&&batch.dxfPaths.length===batch.drawingCount)
  &&paths.every(name=>typeof name==='string'&&/^drawings\/[^\\]+\.dxf$/.test(name))&&ids.every(id=>typeof id==='string'&&id.length>0)&&new Set(paths).size===103&&new Set(ids).size===103&&JSON.stringify(b.batches.flatMap(batch=>batch.dxfPaths))===JSON.stringify(paths)
  &&b.sourceWorkspaceSHA256===g.workspaceSHA256&&b.sourceDrawingIndexSHA256===sha256(canonical(g.drawingIndex));
}

export async function runNativeDwgLiveAcceptance(){
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(root,'artifacts/native-dwg-wasm');
fs.mkdirSync(out,{recursive:true});
const origin='https://tensorarchitect.cxs503.workers.dev';
const expectedVersion=process.env.NATIVE_DWG_EXPECTED_VERSION??JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version;
const expectedRevision=process.env.NATIVE_DWG_EXPECTED_REVISION;
if(!/^[a-f0-9]{40}$/.test(expectedRevision??''))throw new Error('Provide the exact deployed NATIVE_DWG_EXPECTED_REVISION before live acceptance');
if(!process.env.NATIVE_DWG_DEPLOYMENT_MANIFEST)throw new Error('Provide NATIVE_DWG_DEPLOYMENT_MANIFEST for the exact published asset bundle');
const deploymentManifestPath=path.resolve(process.env.NATIVE_DWG_DEPLOYMENT_MANIFEST);
const deploymentManifestBytes=fs.readFileSync(deploymentManifestPath),deploymentManifest=JSON.parse(deploymentManifestBytes);
const expectedRelease=expectedNativeDwgLiveRelease(deploymentManifest,{version:expectedVersion,revision:expectedRevision,missionSHA256:process.env.EXPECTED_MISSION_WORKER_SHA256});
const reproductionScriptSHA256=sha256(fs.readFileSync(fileURLToPath(import.meta.url))),deploymentManifestSHA256=sha256(deploymentManifestBytes);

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
const batchResults=[],observed=[];let exampleConverted=0;
let page,context,fatal=null,identity=null,generation=null,assetRecords=null,progressTimer=null;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const check=(name,passed,details)=>{
 checks.push({name,passed:Boolean(passed),...(details===undefined?{}:{details})});
 if(!passed)throw new Error(name+' failed');
 console.log(JSON.stringify({gate:name,passed:true}));
};
async function saveDownload(item,name){
 const file=path.join(out,name);fs.mkdirSync(path.dirname(file),{recursive:true});await item.saveAs(file);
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
 // caching remains active for every sequential 10 MiB WASM worker load.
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
 check('actualDeployedVersionAndSourceRevision',nativeDwgLiveIdentityMatches(identity,expectedRelease),identity);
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
  const batchIndex=JSON.parse(delivery.files.find(f=>f.name==='cad-batches/index.json').content),drawingIndex=JSON.parse(delivery.files.find(f=>f.name==='drawing-index.json').content);
  globalThis.__nativeDwgAcceptanceBatches=delivery.files.filter(f=>/^cad-batches\/cad-batch-\d{3}\.zip$/.test(f.name));
  const link=document.createElement('a'),url=URL.createObjectURL(new Blob([delivery.bytes],{type:'application/zip'}));
  link.href=url;link.download='public-production-input.zip';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
  return {taskCount:delivery.manifest.summary.taskCount,executedCount:delivery.manifest.summary.executedCount,drawingCount:delivery.manifest.drawingCount,zipSHA256:delivery.zipSHA256,bytes:delivery.bytes.length,workspaceSHA256:delivery.manifest.workspaceSHA256,engineeringApproved:delivery.manifest.engineeringApproved,batchIndex,drawingIndex};
 });
 const productionBytes=await saveDownload(await productionEvent,'production-input.zip');
 check('liveGeneratorProducedCompletePublicCadBatches',nativeDwgLiveProductionMatches(generation,productionBytes),{drawingCount:generation.drawingCount,batches:generation.batchIndex.batches.map(b=>b.drawingCount),zipSHA256:generation.zipSHA256});
 fs.mkdirSync(path.join(out,'cad-batches'),{recursive:true});fs.writeFileSync(path.join(out,'cad-batches/index.json'),JSON.stringify(generation.batchIndex,null,2)+'\n');fs.writeFileSync(path.join(out,'production-drawing-index.json'),JSON.stringify(generation.drawingIndex,null,2)+'\n');
 for(const batch of generation.batchIndex.batches){
  check('batch'+batch.batchNumber+'SafeInputPath',/^cad-batches\/cad-batch-\d{3}\.zip$/.test(batch.name));
  const event=page.waitForEvent('download',{timeout:60000});
  await page.evaluate(name=>{const file=globalThis.__nativeDwgAcceptanceBatches.find(f=>f.name===name);if(!file)throw new Error('Deployed generator omitted CAD batch');const link=document.createElement('a'),url=URL.createObjectURL(new Blob([file.content],{type:'application/zip'}));link.href=url;link.download=name.split('/').at(-1);document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);},batch.name);
  const bytes=await saveDownload(await event,batch.name);check('batch'+batch.batchNumber+'DeployedGeneratorInputHashMatchesIndex',bytes.length===batch.bytes&&digest(bytes)===batch.sha256);
 }
 await page.evaluate(()=>{delete globalThis.__nativeDwgAcceptanceBatches;});
 const source=await page.evaluate(async()=>{
  const {createNativeDwgExample}=await import('/core/native-dwg.js');
  return Array.from(createNativeDwgExample().bytes);
 });
 fs.writeFileSync(path.join(out,'browser-example.source.dxf'),Buffer.from(source));
 await page.locator('#load-example').click();await page.locator('#convert').click();
 await page.waitForFunction(()=>document.getElementById('run-status').textContent.startsWith('处理完成'),undefined,{timeout:90000});
 check('actualFourEntityWasmConversionAndReadback',await page.locator('#results td:nth-child(2)').textContent()==='已通过');
 exampleConverted=1;
 await download('browser-native-dwg.zip');
 await page.locator('#dwg-input').setInputFiles(path.join(out,'production-input.zip'));
 await page.waitForFunction(()=>/100 张|64 MiB|16 MiB/.test(document.getElementById('input-summary').textContent),undefined,{timeout:45000});
 check('oversizeFullProductionZipRejectedWithoutRelaxingLimits',await page.locator('#convert').isDisabled()&&await page.locator('#download').isDisabled());
 for(const batch of generation.batchIndex.batches){
  await page.locator('#dwg-input').setInputFiles(path.join(out,batch.name));
  await page.waitForFunction(count=>document.getElementById('input-summary').textContent.includes('选中 '+count+' 张生产 DXF'),batch.drawingCount,{timeout:45000});
  check('batch'+batch.batchNumber+'IndexedDrawingsAccepted',!await page.locator('#convert').isDisabled()&&(await page.locator('#input-summary').textContent()).includes('CAD 分包 '+batch.batchNumber+' / '+generation.batchIndex.batchCount));
  await page.locator('#convert').click();
  progressTimer=setInterval(()=>page.locator('#results td:nth-child(2)').allTextContents().then(states=>console.log(JSON.stringify({progress:'production-browser-conversion',batchNumber:batch.batchNumber,passed:states.filter(s=>s==='已通过').length,total:batch.drawingCount,elapsedSeconds:Math.round((Date.now()-startedAt)/1000)}))).catch(()=>{}),20000);
  await page.waitForFunction(()=>document.getElementById('run-status').textContent.startsWith('处理完成'),undefined,{timeout:900000});
  clearInterval(progressTimer);progressTimer=null;
  const states=await page.locator('#results td:nth-child(2)').allTextContents(),paths=await page.locator('#results td:first-child').allTextContents();
  check('batch'+batch.batchNumber+'ActualBrowserConversionAndReadback',states.length===batch.drawingCount&&states.every(s=>s==='已通过')&&JSON.stringify(paths)===JSON.stringify(batch.dxfPaths));observed.push(...paths);
  const suffix=String(batch.batchNumber).padStart(3,'0');await page.screenshot({path:path.join(out,'browser-batch-'+suffix+'-success.png'),fullPage:true});
  const archiveName='browser-native-dwg-batch-'+suffix+'.zip',bytes=await download(archiveName);batchResults.push({batchNumber:batch.batchNumber,inputName:batch.name,inputSHA256:batch.sha256,drawingCount:states.length,outputArchive:archiveName,outputBytes:bytes.length,outputSHA256:digest(bytes)});
 }
 check('actualBrowserAllIndexedCadBatchesConvertedAndReadBack',observed.length===generation.drawingCount&&new Set(observed).size===generation.drawingCount&&JSON.stringify(observed)===JSON.stringify(generation.drawingIndex.map(s=>s.dxf)));
 const firstBatch=generation.batchIndex.batches[0];check('cancellationUsesFirst100DrawingBatch',firstBatch.drawingCount===100);
 await page.locator('#dwg-input').setInputFiles([]);
 await page.locator('#dwg-input').setInputFiles(path.join(out,firstBatch.name));
 await page.waitForFunction(count=>document.getElementById('input-summary').textContent.includes('选中 '+count+' 张生产 DXF'),firstBatch.drawingCount,{timeout:45000});
 await page.locator('#convert').click();await page.locator('#cancel').click();
 await page.waitForFunction(()=>document.getElementById('run-status').textContent.startsWith('已停止'),undefined,{timeout:15000});
 check('cancellationAccountsForEveryInput',await page.locator('#results tr').count()===firstBatch.drawingCount&&JSON.stringify(await page.locator('#results td:first-child').allTextContents())===JSON.stringify(firstBatch.dxfPaths));
 check('cancelledBatchHasDownloadableReport',!await page.locator('#download').isDisabled());
 await download('browser-native-dwg-cancelled.zip');
 await page.locator('#dwg-input').setInputFiles({name:'wrong-unit.dxf',mimeType:'application/dxf',buffer:Buffer.from(Buffer.from(source).toString('utf8').replace('$INSUNITS\n70\n4','$INSUNITS\n70\n6'))});
 await page.waitForFunction(()=>document.getElementById('input-summary').textContent.includes('毫米'));
 check('wrongUnitsRejectedAndOldDownloadInvalidated',await page.locator('#convert').isDisabled()&&await page.locator('#download').isDisabled());
 await page.locator('#dwg-input').setInputFiles({name:'direct-native-file.dxf',mimeType:'application/dxf',buffer:Buffer.from(source)});
 await page.waitForFunction(()=>document.getElementById('input-summary').textContent.includes('已选择 1 张图纸'));
 check('directFileUploadUsesActualBytesDespiteBlobBytesMethod',!await page.locator('#convert').isDisabled()&&await page.locator('#download').isDisabled()&&await page.locator('#dwg-input').evaluate(input=>input.files[0].size)===Buffer.from(source).length);
 await page.setViewportSize({width:390,height:844});
 check('mobileNoHorizontalOverflow',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.screenshot({path:path.join(out,'browser-mobile.png')});
 check('workerHasMatchingExplicitWasmCSP',headers.some(h=>h.path==='/native-dwg-worker.js'&&h.status===200&&h.csp?.includes("'wasm-unsafe-eval'")&&!h.csp?.includes("'unsafe-eval'")),headers.filter(h=>h.path==='/native-dwg-worker.js').slice(0,1));
 check('noBrowserPageErrors',errors.length===0);
 const endingIdentity=await page.evaluate(async()=>{
  const b=await (await fetch('/build-info.json',{cache:'no-store'})).json();
  const s=await (await fetch('/api/agent/status',{cache:'no-store'})).json();
  return {version:b.version,releaseId:b.releaseId,sourceRevision:b.sourceRevision,sourceContentSHA256:b.sourceContentSHA256,workerSourceRevision:s.release?.sourceRevision,workerVersion:s.release?.version,workerKernelSHA256:s.release?.kernelSHA256};
 });
 check('sameDeploymentStillActiveAfterAllConversions',nativeDwgLiveIdentityMatches(endingIdentity,expectedRelease),endingIdentity);
 check('onlySameOriginGETAndZeroProjectUpload',requests.every(r=>r.url.startsWith(origin+'/')&&r.method==='GET'));
 check('acceptanceScriptAndExpectedManifestRemainUnchanged',sha256(fs.readFileSync(fileURLToPath(import.meta.url)))===reproductionScriptSHA256&&sha256(fs.readFileSync(deploymentManifestPath))===deploymentManifestSHA256);
}catch(error){
 fatal=String(error.stack??error);
 if(page)await page.screenshot({path:path.join(out,'browser-failure.png'),fullPage:true}).catch(()=>{});
}finally{
 if(progressTimer)clearInterval(progressTimer);
 await Promise.allSettled(pendingNetworkSizes);
 const report={format:'tensorarchitect-native-dwg-live-browser-validation',schemaVersion:1,executedAt:new Date().toISOString(),elapsedSeconds:(Date.now()-startedAt)/1000,origin,browser:await browser.version(),expectedVersion,expectedRevision,expectedRelease,deploymentManifestSHA256,reproductionScriptSHA256,sourceIdentityScope:'Both start and end HTTPS identities match the supplied frozen public deployment manifest and separately supplied mission-worker SHA-256; native runtime bytes match the immutable pin. This does not hash every deployed source response.',identity,scope:'real production-origin Chromium, public fixture generated by deployed production code, every indexed CAD batch plus four-entity example converted and downloaded',expectedProductionDrawings:generation?.drawingCount??null,convertedProductionDrawings:observed.length,convertedBrowserDrawings:observed.length+exampleConverted,batchCount:batchResults.length,batches:batchResults,cancelledBatchNumber:generation?.batchIndex?.batches[0]?.batchNumber??null,runtimeSourceCommit:pin.sourceCommit,runtimeArchiveSHA256:pin.sha256,assetRecords,generation,checks,errors,fatal,requestCount:requests.length,uploadedProjectRequests:requests.filter(r=>r.method!=='GET').length,wasmGETRequests:requests.filter(r=>r.url===origin+'/vendor/native-dwg/native-dwg-engine.wasm').length,reportedNativeAssetResponseBodyBytes:networkSizes.reduce((sum,r)=>sum+(r.responseBodySize??0),0),networkSizes,failedRequests,headers:[...new Map(headers.map(h=>[h.path, h])).values()],downloads,engineeringApproved:false,cadApplicationVisualReview:'not-run'};
 fs.writeFileSync(path.join(out,'browser-validation.json'),JSON.stringify(report,null,2)+'\n');
 fs.writeFileSync(path.join(out,'browser-requests.json'),JSON.stringify(requests,null,2)+'\n');
 console.log(JSON.stringify({format:report.format,checks:checks.length,passed:checks.filter(c=>c.passed).length,fatal,identity,downloads,uploadedProjectRequests:report.uploadedProjectRequests}));
 await browser.close();
}
if(fatal||checks.some(c=>!c.passed))throw new Error(fatal??'A live browser verification check failed');

}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await runNativeDwgLiveAcceptance();
