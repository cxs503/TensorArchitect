#!/usr/bin/env node
/** Actual Chromium use of the standalone native DWG page; synthetic files only. */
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
 res.setHeader('content-type',types[path.extname(target)]??'application/octet-stream');res.end(fs.readFileSync(target));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port,checks=[],errors=[],requests=[];
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1280,height:900},acceptDownloads:true});
 page.on('pageerror',error=>errors.push(String(error)));
 page.on('request',request=>requests.push({url:request.url(),method:request.method()}));
 await page.goto(origin+'/native-dwg.html');
 await page.waitForFunction(()=>document.getElementById('engine-status').textContent==='浏览器引擎已就绪',undefined,{timeout:20000});
 checks.push({name:'actualEngineManifestAvailable',passed:true});
 await page.locator('#load-example').click();
 await page.locator('#convert').click();
 await page.waitForFunction(()=>document.querySelector('#results td:nth-child(2)')?.textContent==='已通过',undefined,{timeout:60000});
 checks.push({name:'actualFourEntityWasmConversionAndReadback',passed:true});
 const source=createNativeDwgExample();fs.writeFileSync(path.join(out,'browser-example.source.dxf'),source.bytes);
 const downloadEvent=page.waitForEvent('download');await page.locator('#download').click();const download=await downloadEvent;
 const zip=path.join(out,'browser-native-dwg.zip');await download.saveAs(zip);
 checks.push({name:'actualDownloadedZip',passed:fs.statSync(zip).size>1000});
 await page.locator('#dwg-input').setInputFiles({name:'wrong-unit.dxf',mimeType:'application/dxf',buffer:Buffer.from(new TextDecoder().decode(source.bytes).replace('$INSUNITS\n70\n4','$INSUNITS\n70\n6'))});
 await page.waitForFunction(()=>document.getElementById('input-summary').textContent.includes('毫米'));
 checks.push({name:'wrongUnitsRejectedAndOldDownloadInvalidated',passed:await page.locator('#convert').isDisabled()&&await page.locator('#download').isDisabled()});
 await page.setViewportSize({width:390,height:844});
 checks.push({name:'mobileNoHorizontalOverflow',passed:await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)});
 await page.screenshot({path:path.join(out,'browser-mobile.png')});
 checks.push({name:'noBrowserPageErrors',passed:errors.length===0});
 checks.push({name:'onlySameOriginStaticGET',passed:requests.every(r=>r.url.startsWith(origin+'/')&&r.method==='GET')});
 const report={format:'tensorarchitect-native-dwg-browser-validation',schemaVersion:1,executedAt:new Date().toISOString(),browser:await browser.version(),scope:'real local Chromium, public four-entity synthetic DXF, no production deploy',checks,errors,requestCount:requests.length,uploadedProjectRequests:requests.filter(r=>r.method!=='GET').length,zip:{bytes:fs.statSync(zip).size,sha256:createHash('sha256').update(fs.readFileSync(zip)).digest('hex')},engineeringApproved:false};
 fs.writeFileSync(path.join(out,'browser-validation.json'),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report));
 if(checks.some(c=>!c.passed))throw new Error('A browser verification check failed');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
