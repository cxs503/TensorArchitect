#!/usr/bin/env node
/** Actual Chromium conversion of every CAD batch, plus first-batch cancellation. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createNativeDwgExample} from '../dist/core/native-dwg.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),dist=path.join(root,'dist'),out=path.join(root,'artifacts/native-dwg-wasm');
fs.mkdirSync(out,{recursive:true});
const {chromium}=await import(pathToFileURL(process.env.NATIVE_PLAYWRIGHT_ENTRY).href);
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.wasm':'application/wasm','.zip':'application/zip','.txt':'text/plain; charset=utf-8'};
const server=http.createServer((req,res)=>{
 let pathname;try{pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);}catch{res.writeHead(400).end();return;}
 const target=path.resolve(dist,'.'+pathname);if(!target.startsWith(dist+path.sep)||!fs.existsSync(target)||!fs.statSync(target).isFile()){res.writeHead(404).end();return;}
 res.setHeader('content-security-policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
 res.setHeader('content-type',types[path.extname(target)]??'application/octet-stream');res.end(fs.readFileSync(target));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port,checks=[],errors=[],requests=[],downloads=[];
const launch={headless:true};
if(process.env.NATIVE_CHROMIUM_MODULE){const {default:runtime}=await import(pathToFileURL(process.env.NATIVE_CHROMIUM_MODULE).href);launch.executablePath=await runtime.executablePath();launch.args=runtime.args.filter(arg=>!/^--(?:disable-web-security|allow-running-insecure-content|disable-site-isolation-trials|single-process|disable-features|enable-features)(?:=|$)/.test(arg));}
const browser=await chromium.launch(launch);
let page,fatal=null,batchIndex=null,expectedDrawingCount=null,exampleConverted=0;
const batchResults=[],observed=[],digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const check=(name,passed)=>{checks.push({name,passed:Boolean(passed)});if(!passed)throw new Error(name+' failed');};
async function download(name){
 const event=page.waitForEvent('download');await page.locator('#download').click();const item=await event,file=path.join(out,name);await item.saveAs(file);
 const b=fs.readFileSync(file);check(name+'DownloadedActualBytes',b.length>100);const record={name,bytes:b.length,sha256:digest(b)};downloads.push(record);return record;
}
try{
 batchIndex=JSON.parse(fs.readFileSync(path.join(out,'cad-batches/index.json'),'utf8'));
 const drawingIndex=JSON.parse(fs.readFileSync(path.join(out,'production-drawing-index.json'),'utf8'));expectedDrawingCount=drawingIndex.length;
 check('publicFixtureHasCompleteMultipleCadBatches',batchIndex.format==='tensorarchitect-cad-conversion-batch-index'&&batchIndex.sourceDrawingCount===expectedDrawingCount&&batchIndex.packagedDrawingCount===expectedDrawingCount&&batchIndex.unconvertibleDrawingCount===0&&batchIndex.batchCount===batchIndex.batches.length&&batchIndex.batches.length>=2);
 page=await browser.newPage({viewport:{width:1280,height:900},acceptDownloads:true});
 page.on('pageerror',error=>errors.push(String(error)));
 page.on('request',request=>requests.push({url:request.url(),method:request.method()}));
 await page.goto(origin+'/native-dwg.html');
 await page.waitForFunction(()=>document.getElementById('engine-status').textContent==='浏览器引擎已就绪',undefined,{timeout:20000});
 check('actualEngineManifestAvailable',true);
 await page.locator('#load-example').click();
 await page.locator('#convert').click();
 await page.waitForFunction(()=>document.getElementById('run-status').textContent.startsWith('处理完成'),undefined,{timeout:60000});
 check('actualFourEntityWasmConversionAndReadback',await page.locator('#results td:nth-child(2)').textContent()==='已通过');
 exampleConverted=1;
 const source=createNativeDwgExample();fs.writeFileSync(path.join(out,'browser-example.source.dxf'),source.bytes);
 await download('browser-native-dwg.zip');
 await page.locator('#dwg-input').setInputFiles(path.join(out,'production-input.zip'));
 await page.waitForFunction(()=>/100 张|64 MiB|16 MiB/.test(document.getElementById('input-summary').textContent),undefined,{timeout:30000});
 check('oversizeFullProductionZipRejectedWithoutRelaxingLimits',await page.locator('#convert').isDisabled()&&await page.locator('#download').isDisabled());
 for(const batch of batchIndex.batches){
  check('batch'+batch.batchNumber+'SafeInputPath',/^cad-batches\/cad-batch-\d{3}\.zip$/.test(batch.name));
  const input=fs.readFileSync(path.join(out,batch.name));check('batch'+batch.batchNumber+'InputHashMatchesIndex',input.length===batch.bytes&&digest(input)===batch.sha256);
  await page.locator('#dwg-input').setInputFiles(path.join(out,batch.name));
  await page.waitForFunction(count=>document.getElementById('input-summary').textContent.includes('选中 '+count+' 张生产 DXF'),batch.drawingCount,{timeout:30000});
  check('batch'+batch.batchNumber+'IndexedDrawingsAccepted',!await page.locator('#convert').isDisabled()&&(await page.locator('#input-summary').textContent()).includes('CAD 分包 '+batch.batchNumber+' / '+batchIndex.batchCount));
  await page.locator('#convert').click();
  await page.waitForFunction(()=>document.getElementById('run-status').textContent.startsWith('处理完成'),undefined,{timeout:600000});
  const states=await page.locator('#results td:nth-child(2)').allTextContents(),paths=await page.locator('#results td:first-child').allTextContents();
  check('batch'+batch.batchNumber+'ActualBrowserConversionAndReadback',states.length===batch.drawingCount&&states.every(s=>s==='已通过')&&JSON.stringify(paths)===JSON.stringify(batch.dxfPaths));observed.push(...paths);
  const suffix=String(batch.batchNumber).padStart(3,'0');await page.screenshot({path:path.join(out,'browser-batch-'+suffix+'-success.png'),fullPage:true});
  const output=await download('browser-native-dwg-batch-'+suffix+'.zip');batchResults.push({batchNumber:batch.batchNumber,inputName:batch.name,inputSHA256:batch.sha256,drawingCount:states.length,outputArchive:output.name,outputBytes:output.bytes,outputSHA256:output.sha256});
 }
 check('actualBrowserAllIndexedCadBatchesConvertedAndReadBack',observed.length===expectedDrawingCount&&new Set(observed).size===expectedDrawingCount&&JSON.stringify(observed)===JSON.stringify(drawingIndex.map(s=>s.dxf)));
 // Exercise real worker termination and complete accounting, even with zero successes.
 const firstBatch=batchIndex.batches[0];check('cancellationUsesFirst100DrawingBatch',firstBatch.drawingCount===100);
 await page.locator('#dwg-input').setInputFiles([]);
 await page.locator('#dwg-input').setInputFiles(path.join(out,firstBatch.name));
 await page.waitForFunction(count=>document.getElementById('input-summary').textContent.includes('选中 '+count+' 张生产 DXF'),firstBatch.drawingCount,{timeout:30000});
 await page.locator('#convert').click();await page.locator('#cancel').click();
 await page.waitForFunction(()=>document.getElementById('run-status').textContent.startsWith('已停止'),undefined,{timeout:15000});
 check('cancellationAccountsForEveryInput',await page.locator('#results tr').count()===firstBatch.drawingCount&&JSON.stringify(await page.locator('#results td:first-child').allTextContents())===JSON.stringify(firstBatch.dxfPaths));
 check('cancelledBatchHasDownloadableReport',!await page.locator('#download').isDisabled());
 await download('browser-native-dwg-cancelled.zip');
 await page.locator('#dwg-input').setInputFiles({name:'wrong-unit.dxf',mimeType:'application/dxf',buffer:Buffer.from(new TextDecoder().decode(source.bytes).replace('$INSUNITS\n70\n4','$INSUNITS\n70\n6'))});
 await page.waitForFunction(()=>document.getElementById('input-summary').textContent.includes('毫米'));
 check('wrongUnitsRejectedAndOldDownloadInvalidated',await page.locator('#convert').isDisabled()&&await page.locator('#download').isDisabled());
 await page.locator('#dwg-input').setInputFiles({name:'direct-native-file.dxf',mimeType:'application/dxf',buffer:Buffer.from(source.bytes)});
 await page.waitForFunction(()=>document.getElementById('input-summary').textContent.includes('已选择 1 张图纸'));
 check('directFileUploadUsesActualBytesDespiteBlobBytesMethod',!await page.locator('#convert').isDisabled()&&await page.locator('#download').isDisabled()&&await page.locator('#dwg-input').evaluate(input=>input.files[0].size)===Buffer.from(source.bytes).length);
 await page.setViewportSize({width:390,height:844});
 check('mobileNoHorizontalOverflow',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.screenshot({path:path.join(out,'browser-mobile.png')});
 check('noBrowserPageErrors',errors.length===0);
 check('onlySameOriginStaticGET',requests.every(r=>r.url.startsWith(origin+'/')&&r.method==='GET'));
}catch(error){
 fatal=String(error.stack??error);if(page)await page.screenshot({path:path.join(out,'browser-failure.png'),fullPage:true}).catch(()=>{});
}finally{
 const report={format:'tensorarchitect-native-dwg-browser-validation',schemaVersion:1,executedAt:new Date().toISOString(),browser:await browser.version(),scope:'real local Chromium, public four-entity synthetic DXF and every indexed production CAD batch, no production deploy',expectedProductionDrawings:expectedDrawingCount,convertedProductionDrawings:observed.length,convertedBrowserDrawings:observed.length+exampleConverted,batchCount:batchResults.length,batches:batchResults,cancelledBatchNumber:batchIndex?.batches[0]?.batchNumber??null,checks,errors,fatal,requestCount:requests.length,uploadedProjectRequests:requests.filter(r=>r.method!=='GET').length,downloads,engineeringApproved:false};
 fs.writeFileSync(path.join(out,'browser-validation.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
 await browser.close();await new Promise(resolve=>server.close(resolve));
}
if(fatal||checks.some(c=>!c.passed))throw new Error(fatal??'A browser verification check failed');
