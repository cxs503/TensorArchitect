#!/usr/bin/env node
/** Real UI capacity audit; the synthetic workspace is imported through the file input. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';

const ownRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
function option(name,fallback){const i=process.argv.indexOf(name);return i<0?fallback:path.resolve(process.argv[i+1]??(()=>{throw new Error('Missing '+name);})());}
const appRoot=option('--project-root',ownRoot),inputPath=option('--input',null),out=option('--output',null);
if(!inputPath||!out)throw new Error('Pass --input design-production.json and --output an empty artifact directory.');
if(fs.existsSync(out)&&fs.readdirSync(out).length)throw new Error('Output must be empty; previous audit evidence is preserved.');
fs.mkdirSync(out,{recursive:true});
const dist=path.join(appRoot,'dist'),hash=b=>createHash('sha256').update(b).digest('hex');
const canonical=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
async function fileHash(file){const h=createHash('sha256');for await(const chunk of fs.createReadStream(file))h.update(chunk);return h.digest('hex');}
const inputBytes=fs.readFileSync(inputPath),input=JSON.parse(inputBytes),taskId=input.tasks?.[0]?.id;
if(input.format!=='tensorarchitect-design-production'||input.tasks?.length!==1||input.tasks[0].input?.thermal?.steps?.length!==8760||input.tasks[0].input?.accounting?.steps?.length!==8760)throw new Error('This audit requires the actual one-task 8760-interval public synthetic workspace.');
const checks=[],errors=[],crashes=[],requests=[],served=new Map(),downloads=[],timings={},observations={};
const check=(name,passed,details={})=>{checks.push({name,passed:Boolean(passed),...details});console.log(JSON.stringify({gate:name,passed:Boolean(passed),...details}));if(!passed)throw new Error(name+' failed');};
const sourceNames=['dist/design-production.html','dist/design-production-ui.js','dist/core/design-production.js','dist/core/building-thermal-tools.js','dist/core/production-data.js','dist/core/production-drawings.js','dist/core/production-tools.js','dist/core/operational-energy.js','dist/core/production-cad-batches.js'];
const sources=()=>Object.fromEntries(sourceNames.map(name=>[name,hash(fs.readFileSync(path.join(appRoot,name)))]));
const sourceBefore=sources(),started=Date.now();
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.ico':'image/x-icon'};
const server=http.createServer((req,res)=>{
 if(req.method!=='GET'){res.writeHead(405).end();return;}
 let pathname;try{pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);}catch{res.writeHead(400).end();return;}
 const target=path.resolve(dist,'.'+pathname);if(!target.startsWith(dist+path.sep)||!fs.existsSync(target)||!fs.statSync(target).isFile()){res.writeHead(404).end();return;}
 const bytes=fs.readFileSync(target);served.set(pathname,{path:pathname,bytes:bytes.length,sha256:hash(bytes)});
 res.setHeader('content-security-policy',"default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
 res.setHeader('content-type',types[path.extname(target)]??'application/octet-stream');res.end(bytes);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
let browser,page,context,fatal=null,browserVersion=null,independent=null;
async function savedDownload(button,name){
 const event=page.waitForEvent('download',{timeout:300000});await button.click({timeout:300000});const download=await event,file=path.join(out,name);await download.saveAs(file);
 const record={name,suggestedFilename:download.suggestedFilename(),bytes:fs.statSync(file).size,sha256:await fileHash(file)};downloads.push(record);return {file,...record};
}
async function snapshot(label){
 observations[label]=await page.evaluate(()=>({resultHtmlBytes:new TextEncoder().encode(document.getElementById('production-results').innerHTML).length,resultPreCharacters:[...document.querySelectorAll('#production-results pre')].reduce((n,e)=>n+e.textContent.length,0),domElements:document.querySelectorAll('*').length,heapUsedBytes:performance.memory?.usedJSHeapSize??null,taskCount:document.getElementById('production-count').textContent,state:document.getElementById('production-state').textContent,error:document.getElementById('production-error').textContent,downloadEnabled:!document.getElementById('production-export').disabled}));
}
try{
 const {chromium}=await import(pathToFileURL(process.env.NATIVE_PLAYWRIGHT_ENTRY).href),launch={headless:true};
 if(process.env.NATIVE_CHROMIUM_MODULE){const {default:runtime}=await import(pathToFileURL(process.env.NATIVE_CHROMIUM_MODULE).href);launch.executablePath=await runtime.executablePath();launch.args=runtime.args.filter(arg=>!/^--(?:disable-web-security|allow-running-insecure-content|disable-site-isolation-trials|single-process|disable-features|enable-features)(?:=|$)/.test(arg));}
 browser=await chromium.launch(launch);browserVersion=await browser.version();context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true,serviceWorkers:'block'});page=await context.newPage();
 page.on('pageerror',error=>errors.push(String(error)));page.on('crash',()=>crashes.push({elapsedSeconds:(Date.now()-started)/1000}));context.on('request',request=>requests.push({url:request.url(),method:request.method()}));
 const response=await page.goto(origin+'/design-production.html',{waitUntil:'networkidle',timeout:45000});check('realProductionPageHTTP200',response?.status()===200);
 let start=Date.now();await page.locator('#production-import').setInputFiles(inputPath);
 await page.waitForFunction(id=>document.querySelector('[data-task="'+id+'"]')||document.getElementById('production-error').textContent,taskId,{timeout:90000});timings.importSeconds=(Date.now()-start)/1000;
 check('actualFileInputImportedOneAnnualTask',await page.locator('.production-task').count()===1&&(await page.locator('#production-error').textContent())==='');
 await snapshot('afterImport');
 const workspaceDownload=await savedDownload(page.locator('#production-json'),'downloaded-design-production.json'),downloadedWorkspace=JSON.parse(fs.readFileSync(workspaceDownload.file));
 check('actualDownloadedInputPreservesEntireWorkspace',hash(canonical(downloadedWorkspace))===hash(canonical(input)),{bytes:workspaceDownload.bytes,sha256:workspaceDownload.sha256});
 await page.locator('#production-import').setInputFiles(workspaceDownload.file);
 await page.waitForFunction(()=>document.getElementById('production-import').value===''||document.getElementById('production-error').textContent,undefined,{timeout:90000});
 const roundTripError=await page.locator('#production-error').textContent();
 check('unmodifiedUiInputDownloadCanBeReimported',workspaceDownload.bytes<=16*1024*1024&&roundTripError===''&&await page.locator('.production-task').count()===1,{bytes:workspaceDownload.bytes,importLimitBytes:16*1024*1024,error:roundTripError});
 start=Date.now();await page.locator('#production-run').click({timeout:300000});
 await page.waitForFunction(()=>document.getElementById('production-state').textContent==='已执行 1 项'||document.getElementById('production-error').textContent,undefined,{timeout:300000});timings.runSeconds=(Date.now()-start)/1000;
 const state=await page.locator('[data-task-status="'+taskId+'"]').textContent();
 check('actualUiRunCalculatedOneAnnualTask',state==='已计算'&&(await page.locator('#production-error').textContent())===''&&!await page.locator('#production-export').isDisabled(),{status:state});
 await snapshot('afterRun');
 const tables=await page.locator('#production-results details').evaluateAll(elements=>elements.filter(d=>d.querySelector('table')).map(d=>({summary:d.querySelector('summary').textContent,rows:d.querySelectorAll('tbody tr').length,note:d.querySelector('.field-help')?.textContent??''})));
 const hourly=tables.find(t=>t.summary.includes('8760 行'));
 check('hourlyDomPreviewHas40RowsAndDeclaresAll8760',hourly?.rows===40&&hourly.note.includes('页面预览前 40 行')&&hourly.note.includes('全部 8760 行')&&tables.every(t=>t.rows<=40),{tables});
 check('largeResultIsOfferedAsDownloadInsteadOfJsonDom',await page.locator('[data-download-task-result="'+taskId+'"]').count()===1&&observations.afterRun.resultPreCharacters===0&&observations.afterRun.resultHtmlBytes<1024*1024,{resultHtmlBytes:observations.afterRun.resultHtmlBytes,resultPreCharacters:observations.afterRun.resultPreCharacters});
 await page.locator('#production-results summary').filter({hasText:'完整结果与成果摘要'}).click();
 start=Date.now();const complete=await savedDownload(page.locator('[data-download-task-result="'+taskId+'"]'),'complete-result.json');timings.resultDownloadSeconds=(Date.now()-start)/1000;
 const actual=JSON.parse(fs.readFileSync(complete.file)),thermalSteps=actual.result?.results?.thermal?.results?.steps,energySteps=actual.result?.results?.energy?.results?.steps,series=actual.result?.tables?.find(t=>t.id==='thermal-period-series');
 check('actualDownloadedResultContainsCompletePaired8760Series',thermalSteps?.length===8760&&energySteps?.length===8760&&series?.rows?.length===8760&&thermalSteps.every((s,i)=>s.id==='h'+i&&energySteps[i].id===s.id&&series.rows[i].id===s.id),{thermalSteps:thermalSteps?.length,energySteps:energySteps?.length,tableRows:series?.rows?.length,bytes:complete.bytes,fileSHA256:complete.sha256});
 // Production hashes bind both the calculation and its provenance envelope.
 // Hashing the bare result/input would test a different, unsupported contract.
 const task=input.tasks[0];check('syntheticTaskUsesDirectIndependentInput',task.bindings.length===0&&task.dependsOn.length===0&&task.projectKey===null&&task.objectIds.length===0&&task.spaceIds.length===0);
 const inputHash=hash(canonical({toolId:task.toolId,input:task.input,basis:task.basis,parameterRecords:[],upstream:[],projectKey:null,objectIds:task.objectIds,spaceIds:task.spaceIds})),resultHash=hash(canonical({inputSHA256:actual.inputSHA256,result:actual.result}));
 const shown=await page.locator('#production-results').textContent();
 check('downloadedResultHashMatchesRecordAndDisplayedDigest',actual.resultSHA256===resultHash&&actual.inputSHA256===inputHash&&shown.includes(resultHash),{declaredResultSHA256:actual.resultSHA256,computedResultSHA256:resultHash,inputSHA256:actual.inputSHA256});
 observations.actualResult={bytes:complete.bytes,fileSHA256:complete.sha256,resultSHA256:resultHash,inputSHA256:inputHash,coverage:actual.result.results.thermal.coverage};
 await page.locator('#production-results summary').filter({hasText:'8760 行'}).click();await page.locator('#production-results').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,'annual-result-preview.png')});
 start=Date.now();const delivery=await savedDownload(page.locator('#production-export'),'annual-ui-delivery.zip');timings.deliverySeconds=(Date.now()-start)/1000;
 await page.waitForFunction(()=>document.querySelector('.production-file-summary')?.textContent.includes('SHA-256'),undefined,{timeout:90000});
 const deliveryText=await page.locator('.production-file-summary').textContent();
 check('actualDownloadedDeliveryHashMatchesUiRecord',deliveryText.includes(delivery.sha256),{bytes:delivery.bytes,sha256:delivery.sha256,uiSummary:deliveryText});
 const python=String.raw`
import csv, hashlib, io, json, pathlib, sys, zipfile
archive, result_path, workspace_path = map(pathlib.Path, sys.argv[1:4])
downloaded=json.loads(result_path.read_text()); workspace=json.loads(workspace_path.read_text())
with zipfile.ZipFile(archive) as z:
 names=z.namelist(); manifest=json.loads(z.read('manifest.json')); listed=[f['name'] for f in manifest['files']]
 assert len(names)==len(set(names)) and set(names)==set(listed)|{'manifest.json'} and len(listed)==len(set(listed))
 assert z.testzip() is None
 for f in manifest['files']:
  h=hashlib.sha256(); size=0
  with z.open(f['name']) as stream:
   while chunk:=stream.read(1024*1024): h.update(chunk); size+=len(chunk)
  assert size==f['bytes'] and h.hexdigest()==f['sha256'], f['name']
 execution_names=[n for n in names if n.endswith('/execution.json')]; assert len(execution_names)==1
 execution=json.loads(z.read(execution_names[0])); assert execution['status']=='calculated'
 assert execution['result']==downloaded['result'] and execution['resultSHA256']==downloaded['resultSHA256'] and execution['inputSHA256']==downloaded['inputSHA256']
 assert json.loads(z.read('design-production.json'))==workspace
 report=json.loads(z.read('production-report.json')); assert report['summary']['calculatedCount']==report['summary']['executedCount']==1 and report['tasks'][0]['resultSHA256']==downloaded['resultSHA256']
 stem=execution_names[0].rsplit('/',1)[0]; rows=list(csv.reader(io.StringIO(z.read(stem+'/tables/thermal-period-series.csv').decode('utf-8-sig')))); assert len(rows)==8761
 assert [s['id'] for s in execution['result']['results']['thermal']['results']['steps']]==['h'+str(i) for i in range(8760)]
 assert len(execution['result']['results']['energy']['results']['steps'])==8760
 assert manifest['engineeringApproved'] is False and manifest['readyForConstruction'] is False
 print(json.dumps({'passed':True,'memberCount':len(names),'verifiedManifestFiles':len(listed),'thermalSteps':8760,'energySteps':8760,'hourlyCsvRows':len(rows)-1,'resultSHA256':execution['resultSHA256'],'drawingCount':manifest['drawingCount'],'cadBatchCount':manifest['cadBatchCount'],'source':'actual UI-downloaded ZIP and actual UI-downloaded JSON'}))
`;
 const verified=spawnSync(process.env.PYTHON??'python3',['-c',python,delivery.file,complete.file,workspaceDownload.file],{encoding:'utf8',timeout:180000,maxBuffer:1024*1024});
 try{independent=JSON.parse(verified.stdout);}catch{independent={passed:false,stdout:verified.stdout?.slice(0,1000),stderr:verified.stderr?.slice(0,4000)};}
 check('actualUiDeliveryIndependentlyMatchesCompleteDownloadedResult',verified.status===0&&independent.passed,{independent});
 await snapshot('afterDelivery');
 check('rendererRemainsUsableAfterAnnualDelivery',crashes.length===0&&errors.length===0&&!await page.locator('#production-run').isDisabled()&&!await page.locator('#production-export').isDisabled(),{pageErrors:errors,crashes});
 check('onlySameOriginGetWithoutCloudSave',requests.every(r=>r.url.startsWith(origin+'/')&&r.method==='GET'),{requestCount:requests.length,nonGetRequests:requests.filter(r=>r.method!=='GET').length});
 check('relevantApplicationSourcesUnchangedDuringAudit',JSON.stringify(sourceBefore)===JSON.stringify(sources()));
}catch(error){fatal=String(error.stack??error);if(page&&!page.isClosed())await page.screenshot({path:path.join(out,'annual-ui-failure.png')}).catch(()=>{});}
finally{
 const sourceAfter=sources(),report={format:'tensorarchitect-building-thermal-annual-browser-validation',schemaVersion:1,scope:'actual local Chromium UI capacity audit for public synthetic one-room 8760-hour input; no replacement of UI execution and no claim of real-building annual/code validation',executedAt:new Date().toISOString(),elapsedSeconds:(Date.now()-started)/1000,browser:browserVersion,input:{path:inputPath,bytes:inputBytes.length,sha256:hash(inputBytes),taskId,intervals:8760},applicationRoot:appRoot,sourceBefore,sourceAfter,servedAssets:[...served.values()],timings,observations,downloads,independent,checks,pageErrors:errors,rendererCrashes:crashes,requests,passed:fatal===null&&checks.every(c=>c.passed),fatal};
 fs.writeFileSync(path.join(out,'annual-browser-validation.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:report.passed,checks:checks.length,elapsedSeconds:report.elapsedSeconds,timings,downloads,fatal,report:path.join(out,'annual-browser-validation.json')}));
 if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));
 if(!report.passed)process.exitCode=1;
}
