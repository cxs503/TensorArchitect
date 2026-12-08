/** Real Chromium acceptance for the professional production workbench.
 * Usage: node tests/manual/production-browser.mjs NEW_OUTPUT_DIRECTORY [REPOSITORY_ROOT]
 * Optional runtime selectors: PLAYWRIGHT_MODULE, CHROMIUM_EXECUTABLE_PATH, CHROMIUM_MODULE.
 * All inputs are explicit public synthetic examples. No external inference or project approval.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
import {inflateRawSync} from 'node:zlib';

const [outputArgument,rootArgument,...extra]=process.argv.slice(2);
if(!outputArgument||extra.length)throw new Error('Usage: node tests/manual/production-browser.mjs NEW_OUTPUT_DIRECTORY [REPOSITORY_ROOT]');
const root=path.resolve(rootArgument??path.resolve(import.meta.dirname,'../..'));
const out=path.resolve(outputArgument),dist=path.join(root,'dist');
const sha=data=>createHash('sha256').update(data).digest('hex');
const importModule=specifier=>import(path.isAbsolute(specifier)?pathToFileURL(specifier).href:specifier);
const {chromium}=await importModule(process.env.PLAYWRIGHT_MODULE??'playwright');
const launchOptions={headless:true};
if(process.env.CHROMIUM_EXECUTABLE_PATH)launchOptions.executablePath=path.resolve(process.env.CHROMIUM_EXECUTABLE_PATH);
else if(process.env.CHROMIUM_MODULE){
 const module=await importModule(process.env.CHROMIUM_MODULE),binary=module.default??module;
 if(typeof binary.executablePath!=='function'||!Array.isArray(binary.args))throw new Error('CHROMIUM_MODULE must expose executablePath() and args.');
 launchOptions.executablePath=await binary.executablePath();launchOptions.args=binary.args;
}
fs.mkdirSync(out,{recursive:false});
const report={format:'tensorarchitect-production-browser-validation',schemaVersion:1,startedAt:new Date().toISOString(),scope:'Real local Chromium, explicit public synthetic professional examples, actual downloaded ZIP and persistence; no project approval or remote-model inference.',checks:[],errors:[],requests:[],sourceHashes:{},sourceHashScope:'Every local runtime file served to this browser, plus this reproduction script. Does not attest unrequested release files, CAD-native opening, IFC geometry equivalence or engineering signoff.'};
const pass=(name,details={})=>report.checks.push({name,status:'passed',...details});
const sourceFile='tests/manual/production-browser.mjs';report.sourceHashes[sourceFile]=sha(fs.readFileSync(path.join(root,sourceFile)));
const server=createServer((req,res)=>{
 const pathname=new URL(req.url,'http://localhost').pathname,file=path.resolve(dist,'.'+pathname);
 report.requests.push({method:req.method,url:pathname});
 if(!file.startsWith(dist+path.sep)){res.writeHead(403);res.end();return;}
 try{
  const content=fs.readFileSync(file),name=path.relative(root,file).split(path.sep).join('/'),digest=sha(content);
  if(report.sourceHashes[name]&&report.sourceHashes[name]!==digest)report.errors.push('Runtime changed while serving '+name);
  report.sourceHashes[name]=digest;
  res.setHeader('Content-Type',({'.html':'text/html;charset=utf-8','.js':'application/javascript;charset=utf-8','.css':'text/css;charset=utf-8','.json':'application/json'})[path.extname(file)]??'application/octet-stream');res.setHeader('Cache-Control','no-store');res.end(content);
 }catch{res.writeHead(404);res.end('Not found');}
});

const crcTable=Array.from({length:256},(_,i)=>{let n=i;for(let j=0;j<8;j++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
const crc32=bytes=>{let n=0xffffffff;for(const b of bytes)n=crcTable[(n^b)&255]^(n>>>8);return(n^0xffffffff)>>>0;};
function readZIP(bytes){
 let eocd=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(bytes.readUInt32LE(i)===0x06054b50&&i+22+bytes.readUInt16LE(i+20)===bytes.length){eocd=i;break;}
 assert.ok(eocd>=0,'ZIP end record');assert.equal(bytes.readUInt16LE(eocd+4),0);assert.equal(bytes.readUInt16LE(eocd+6),0);
 const count=bytes.readUInt16LE(eocd+10),centralSize=bytes.readUInt32LE(eocd+12),centralStart=bytes.readUInt32LE(eocd+16);assert.equal(bytes.readUInt16LE(eocd+8),count);assert.equal(centralStart+centralSize,eocd);
 const entries=new Map();let at=centralStart;
 for(let i=0;i<count;i++){
  assert.equal(bytes.readUInt32LE(at),0x02014b50);const flags=bytes.readUInt16LE(at+8),method=bytes.readUInt16LE(at+10),crc=bytes.readUInt32LE(at+16),compressed=bytes.readUInt32LE(at+20),size=bytes.readUInt32LE(at+24),nameLength=bytes.readUInt16LE(at+28),extraLength=bytes.readUInt16LE(at+30),commentLength=bytes.readUInt16LE(at+32),localAt=bytes.readUInt32LE(at+42),name=bytes.subarray(at+46,at+46+nameLength).toString('utf8');
  assert.equal(flags&1,0,'ZIP is not encrypted');assert.ok(!entries.has(name),'unique ZIP entry');assert.ok(!name.startsWith('/')&&!name.split('/').includes('..'),'portable relative ZIP entry');assert.equal(bytes.readUInt32LE(localAt),0x04034b50);
  const localNameLength=bytes.readUInt16LE(localAt+26),localExtraLength=bytes.readUInt16LE(localAt+28),start=localAt+30+localNameLength+localExtraLength;assert.equal(bytes.subarray(localAt+30,localAt+30+localNameLength).toString('utf8'),name);assert.ok(start+compressed<=centralStart);
  const raw=bytes.subarray(start,start+compressed),data=method===0?raw:method===8?inflateRawSync(raw):null;assert.ok(data,'supported ZIP method');assert.equal(data.length,size);assert.equal(crc32(data),crc,'CRC '+name);entries.set(name,data);at+=46+nameLength+extraLength+commentLength;
 }
 assert.equal(at,eocd);return entries;
}
function verifyDelivery(bytes){
 const entries=readZIP(bytes),manifest=JSON.parse(entries.get('manifest.json').toString('utf8')),execution=JSON.parse(entries.get('production-report.json').toString('utf8')),index=JSON.parse(entries.get('drawing-index.json').toString('utf8'));
 assert.equal(entries.size,manifest.files.length+1);assert.equal(manifest.engineeringApproved,false);assert.equal(manifest.readyForConstruction,false);assert.equal(execution.summary.executedCount,18);assert.equal(execution.summary.taskCount,18);assert.equal(execution.summary.readyForConstruction,false);
 for(const file of manifest.files){assert.ok(entries.has(file.name),file.name);const actual=entries.get(file.name);assert.equal(actual.length,file.bytes);assert.equal(sha(actual),file.sha256,'manifest hash '+file.name);}
 for(const sheet of index){assert.ok(entries.has(sheet.dxf));assert.ok(entries.has(sheet.svg));assert.ok(sheet.primitiveCount>0);}
 const paths=[...entries.keys()],dxfCount=paths.filter(x=>x.endsWith('.dxf')).length,svgCount=paths.filter(x=>x.endsWith('.svg')).length,ifcPaths=paths.filter(x=>x.endsWith('.ifc')),books=paths.filter(x=>/^tasks\/.*\/calculation-book\.html$/.test(x));assert.ok(dxfCount>=19);assert.equal(dxfCount,svgCount);assert.ok(ifcPaths.length>=1);assert.equal(books.length,18);assert.ok(ifcPaths.every(p=>entries.get(p).toString('utf8').includes('IFC4')));
 return{fileCount:entries.size,productionDrawingCount:index.length,dxfCount,svgCount,ifcCount:ifcPaths.length,calculationBookCount:books.length,manifestHashCount:manifest.files.length,zipBytes:bytes.length,sha256:sha(bytes),taskStatuses:execution.tasks.map(t=>({id:t.id,toolId:t.toolId,status:t.status}))};
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9*Math.max(1,Math.abs(b)),`${a} != ${b}`);
let browser;
try{
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 browser=await chromium.launch(launchOptions);report.browser=browser.version();
 const context=await browser.newContext({viewport:{width:1480,height:1000},acceptDownloads:true});
 await context.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
 const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',err=>report.errors.push(err.message));page.on('crash',()=>report.errors.push('Chromium renderer crashed'));
 const url='http://127.0.0.1:'+server.address().port+'/design-production.html';
 await page.goto(url);await page.waitForFunction(()=>document.querySelectorAll('.production-tool').length===21);
 assert.equal(await page.locator('#production-filter option').count(),11);assert.equal(await page.locator('[data-task]').count(),0);assert.ok(await page.locator('#production-synthetic').isHidden());assert.ok(await page.locator('#production-export').isDisabled());assert.ok(await page.locator('#production-report').isDisabled());const fileInputBox=await page.locator('#production-import').boundingBox();assert.ok(!fileInputBox||fileInputBox.width<=1&&fileInputBox.height<=1,'Native file input must remain visually hidden behind its labelled button');
 pass('Blank start exposes 21 actual tools and 10 professional filters without loaded sample or prior results');
 for(const scope of await page.locator('#production-filter option').evaluateAll(nodes=>nodes.map(n=>n.value).filter(x=>x!=='all'))){await page.locator('#production-filter').selectOption(scope);assert.ok(await page.locator('.production-tool').count()>0,scope);}await page.locator('#production-filter').selectOption('all');
 pass('All ten discipline filters select available tools');

 await page.locator('#production-example').click();await page.waitForFunction(()=>document.querySelectorAll('[data-task]').length===18);assert.ok(await page.locator('#production-synthetic').isVisible());assert.ok(await page.locator('#production-export').isDisabled());
 const taskMetadata=await page.locator('[data-task]').evaluateAll(nodes=>nodes.map(node=>({id:node.dataset.task,title:node.querySelector('h3').textContent,toolId:node.querySelector('small').textContent.split(' · ')[1]})));
 pass('Explicit synthetic button creates 18 configured tasks and visibly marks synthetic input',{taskCount:taskMetadata.length});
 const run=async()=>{await page.locator('#production-run').click();await page.waitForFunction(()=>!document.querySelector('#production-export').disabled);};
 await run();assert.equal(await page.locator('.production-result').count(),18);assert.equal(await page.locator('.engineering-coverage-card').count(),10);assert.match(await page.locator('#production-state').textContent(),/已执行 18 项/);
 const resultData=await page.locator('.production-result pre').evaluateAll(nodes=>nodes.map(n=>JSON.parse(n.textContent)));assert.equal(resultData.length,18);
 const value=id=>resultData.find(r=>r.result.toolId===id).result.results;
 near(value('hvac.room-load-series').systems[0].peakCoolingW,6220);near(value('electrical.distribution-tree').source.currentA,12000/(Math.sqrt(3)*400));near(value('intelligent.network-capacity').ups.runtimeHours,160/130);near(value('plumbing.pressure-tree').sourceFlowM3S,.0005);near(value('energy.operational.calculate').results.totals.operationalKgCO2e,1.75);assert.equal(value('fire.cause-effect').scenarios[0].status,'pass');
 pass('18 tasks actually execute, 10 coverage cards render and six independent numeric/logical assertions agree');

 for(let i=0;i<18;i++){const result=page.locator('.production-result').nth(i),details=result.locator('details').first();await details.locator('summary').click();assert.equal(await details.getAttribute('open'),'');assert.ok(await details.locator('table,pre').count()>0);await details.locator('summary').click();}
 pass('Every individual task result can be expanded to actual table or result data');
 await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(out,'desktop-sample.png')});

 const pending=page.waitForEvent('download');await page.locator('#production-export').click();const download=await pending,zipPath=path.join(out,'browser-production-delivery.zip');await download.saveAs(zipPath);
 const bytes=fs.readFileSync(zipPath);report.delivery=verifyDelivery(bytes);assert.match(await page.locator('#production-files').textContent(),new RegExp(report.delivery.sha256));pass('Browser downloads actual CAD/BIM/calculation package with ZIP CRC and every manifest hash independently checked',report.delivery);

 await page.setViewportSize({width:390,height:844});await page.locator('.production-result').nth(6).locator('details').first().locator('summary').click();
 const dimensions=await page.evaluate(()=>({scrollWidth:document.documentElement.scrollWidth,viewportWidth:innerWidth}));await page.screenshot({path:path.join(out,'mobile-results.png')});await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(out,'mobile-sample.png')});if(dimensions.scrollWidth>dimensions.viewportWidth)report.layoutOverflow=await page.evaluate(()=>[...document.querySelectorAll('body *')].filter(el=>{const r=el.getBoundingClientRect();return r.width&&r.right>innerWidth+.5;}).slice(0,30).map(el=>({tag:el.tagName,id:el.id,className:el.className,right:el.getBoundingClientRect().right})));assert.ok(dimensions.scrollWidth<=dimensions.viewportWidth,JSON.stringify(dimensions));await page.locator('.production-result').nth(6).locator('details').first().locator('summary').click();pass('390px layout with actual report, an expanded table and ZIP hash stays within viewport',dimensions);await page.setViewportSize({width:1480,height:1000});

 const electrical=taskMetadata.find(t=>t.toolId==='electrical.distribution-tree'),task=page.locator('[data-task="'+electrical.id+'"]');
 await task.locator('details').filter({has:page.getByText('参数表单',{exact:true})}).locator('summary').click();
 const voltage=task.locator('[data-input-path=\'["source","voltageV"]\']');await voltage.fill('415');assert.ok(await page.locator('#production-export').isDisabled());assert.ok(await page.locator('#production-report').isDisabled());assert.equal(await page.locator('#production-files').textContent(),'');assert.equal(await page.locator('.production-result').count(),0);
 await task.locator('[data-basis-task]').fill('SYNTHETIC-TEST：浏览器明确来源修订');await run();let edited=JSON.parse(await page.locator('.production-result').nth(taskMetadata.findIndex(t=>t.id===electrical.id)).locator('pre').textContent());near(edited.result.results.source.currentA,12000/(Math.sqrt(3)*415));
 pass('Numeric and source edits revoke old export immediately; rerun calculates actual changed current');

 await task.locator('details').filter({has:page.getByText('完整计算输入 JSON',{exact:true})}).locator('summary').click();
 let editor=task.locator('[data-task-field=input]');await editor.fill('{');assert.ok(await page.locator('#production-run').isDisabled());assert.ok(await page.locator('#production-export').isDisabled());assert.ok(await page.locator('#production-error').isVisible());
 // Invalid JSON may also be corrected through the still-available scalar form.
 const formDetails=task.locator('details').filter({has:page.getByText('参数表单',{exact:true})});if(await formDetails.getAttribute('open')===null)await formDetails.locator('summary').click();await task.locator('[data-input-path=\'["source","voltageV"]\']').fill('400');
 assert.ok(await page.locator('#production-run').isEnabled());assert.equal(JSON.parse(await task.locator('[data-task-field=input]').inputValue()).source.voltageV,400);await run();
 pass('Invalid JSON disables execution and export; scalar form correction clears the invalid draft and permits recalculation');

 const parameters=[{id:'qa-voltage',label:'合成源电压',discipline:'electrical',kind:'number',unit:'V',value:null,status:'missing',source:'SYNTHETIC-TEST：仅浏览器补录流程',confirmedBy:'',note:''}];
 const parameterEditor=page.locator('#production-parameters-json');await parameterEditor.locator('..').locator('summary').click();await parameterEditor.fill(JSON.stringify(parameters,null,2));await parameterEditor.press('Tab');
 await page.waitForFunction(()=>document.querySelector('[data-param="qa-voltage"][data-param-field="value"]'));
 const bindingsDetails=task.locator('details').filter({has:page.getByText('前置依赖与输入绑定',{exact:true})});if(await bindingsDetails.getAttribute('open')===null)await bindingsDetails.locator('summary').click();await task.locator('[data-task-field=bindings]').fill(JSON.stringify([{targetPath:['source','voltageV'],source:{kind:'parameter',id:'qa-voltage'},targetUnit:'V'}]));await run();
 assert.match(await page.locator('.production-result').nth(taskMetadata.findIndex(t=>t.id===electrical.id)).textContent(),/缺少参数/);assert.match(await page.locator('#production-state').textContent(),/已执行 17 项/);assert.match(await page.locator('#production-missing').textContent(),/1 项/);
 pass('A missing shared parameter blocks its dependent electrical task while 17 independent tasks still execute');
 const parameterValue=page.locator('[data-param="qa-voltage"][data-param-field="value"]');await parameterValue.fill('400');await parameterValue.press('Tab');assert.ok(await page.locator('#production-export').isDisabled());assert.match(await page.locator('#production-missing').textContent(),/0 项/);await run();assert.match(await page.locator('#production-state').textContent(),/已执行 18 项/);
 pass('Entering a provisional shared parameter clears the missing value and restores the dependent calculation');

 await page.locator('#production-save').click();await page.waitForFunction(()=>document.querySelector('#production-save-state').textContent.includes('已保存'));
 await page.reload();await page.waitForFunction(()=>document.querySelectorAll('.production-tool').length===21);assert.equal(await page.locator('[data-task]').count(),0);await page.locator('#production-restore').click();await page.waitForFunction(()=>document.querySelectorAll('[data-task]').length===18);assert.ok(await page.locator('#production-export').isDisabled());assert.ok(await page.locator('#production-report').isDisabled());assert.equal(await page.locator('.production-result').count(),0);assert.equal(await page.locator('[data-param="qa-voltage"][data-param-field="value"]').inputValue(),'400');
 const restoredJSON=JSON.parse(await page.locator('[data-task="'+electrical.id+'"] [data-task-field=input]').inputValue());assert.equal(restoredJSON.source.voltageV,400);assert.match(await page.locator('[data-task="'+electrical.id+'"] [data-basis-task]').inputValue(),/浏览器明确来源修订/);
 pass('IndexedDB save and full page reload restore inputs and corrected drafts but never computed results');

 assert.deepEqual(report.errors,[]);assert.ok(report.requests.every(r=>r.method==='GET'));pass('No uncaught page errors or network inference/write requests');
 for(const [name,hash] of Object.entries(report.sourceHashes))assert.equal(sha(fs.readFileSync(path.join(root,name))),hash,'Source changed during validation: '+name);
 pass('All runtime files actually served and reproduction script remain byte-identical through validation',{sourceFileCount:Object.keys(report.sourceHashes).length});
 report.status='passed';
}catch(err){report.status='failed';report.failure=err.stack;throw err;}
finally{
 report.finishedAt=new Date().toISOString();fs.writeFileSync(path.join(out,'checks.json'),JSON.stringify(report,null,2)+'\n');
 if(browser)await browser.close();if(server.listening)await new Promise(resolve=>server.close(resolve));
 console.log(JSON.stringify({status:report.status,checks:report.checks.length,delivery:report.delivery,report:path.join(out,'checks.json')}));
}
