/** Fixed engineering-workbench browser acceptance.
 * Usage: node tests/manual/engineering-browser.mjs NEW_OUTPUT_DIRECTORY [REPOSITORY_ROOT]
 * Uses current local runtime files and explicitly synthetic inputs; no actual-project conclusions.
 * PLAYWRIGHT_MODULE overrides import('playwright'). CHROMIUM_EXECUTABLE_PATH or an explicit
 * CHROMIUM_MODULE may select an existing Chromium runtime. No private host path is assumed.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';

const [outputArgument,rootArgument,...extra]=process.argv.slice(2);
if(!outputArgument||extra.length)throw new Error('Usage: node tests/manual/engineering-browser.mjs NEW_OUTPUT_DIRECTORY [REPOSITORY_ROOT]');
const root=path.resolve(rootArgument??path.resolve(import.meta.dirname,'../..'));
const out=path.resolve(outputArgument);
const importModule=specifier=>import(path.isAbsolute(specifier)?pathToFileURL(specifier).href:specifier);
const {chromium}=await importModule(process.env.PLAYWRIGHT_MODULE??'playwright');
const launchOptions={headless:true};
if(process.env.CHROMIUM_EXECUTABLE_PATH){
  launchOptions.executablePath=path.resolve(process.env.CHROMIUM_EXECUTABLE_PATH);
}else if(process.env.CHROMIUM_MODULE){
  const module=await importModule(process.env.CHROMIUM_MODULE),binary=module.default??module;
  if(typeof binary.executablePath!=='function'||!Array.isArray(binary.args))throw new Error('CHROMIUM_MODULE must expose executablePath() and args.');
  launchOptions.executablePath=await binary.executablePath();launchOptions.args=binary.args;
}
// Parent must already exist. Exclusive creation prevents replacing previous evidence.
fs.mkdirSync(out,{recursive:false});
const sha=data=>createHash('sha256').update(data).digest('hex');
const report={
  scope:'Real local Chromium and current engineering core; explicit synthetic BIM/structure/energy example; no actual-project conclusions',
  startedAt:new Date().toISOString(),checks:[],errors:[],requests:[],sourceHashes:{},
  sourceHashScope:'Only the five paths listed in sourceHashes are attested. This is a declared runtime-file subset, not all imported dependencies, the reproduction script, or the complete release.'
};
for(const name of ['dist/engineering.html','dist/engineering-ui.js','dist/engineering.css','dist/core/engineering-delivery.js','dist/examples/engineering-workspace.json'])report.sourceHashes[name]=sha(fs.readFileSync(path.join(root,name)));
const server=createServer((req,res)=>{
  report.requests.push({method:req.method,url:req.url});
  const pathname=new URL(req.url,'http://localhost').pathname,file=path.resolve(root,'dist','.'+pathname);
  if(!file.startsWith(path.join(root,'dist')+path.sep)){res.writeHead(403);res.end();return;}
  try{
    const contents=fs.readFileSync(file);
    res.setHeader('Content-Type',({'.html':'text/html;charset=utf-8','.js':'application/javascript','.css':'text/css','.json':'application/json'})[path.extname(file)]??'application/octet-stream');res.end(contents);
  }catch{res.writeHead(404);res.end('Not found');}
});
let browser;
const pass=(name,details={})=>report.checks.push({name,status:'passed',...details});
try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  browser=await chromium.launch(launchOptions);report.browser=browser.version();
  const context=await browser.newContext({viewport:{width:1480,height:1000},acceptDownloads:true});
  const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>report.errors.push(error.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/engineering.html');
  await page.waitForFunction(()=>document.querySelectorAll('#engineering-discipline-inputs input').length===10);
  assert.equal(report.requests.filter(r=>r.url.includes('engineering-workspace.json')).length,0);
  assert.ok(await page.locator('#engineering-export').isDisabled());
  pass('Blank start has no example request or old export status');

  await page.locator('.engineering-example > summary').click();await page.locator('#engineering-example-load').click();
  await page.waitForFunction(()=>!document.querySelector('#engineering-synthetic').hidden);
  assert.equal(report.requests.filter(r=>r.url.includes('engineering-workspace.json')).length,1);
  const jobs=JSON.parse(await page.locator('#engineering-jobs-json').inputValue());
  assert.equal(jobs.length,3);assert.ok(jobs.every(j=>!j.objectIds.length&&!j.spaceIds.length));
  assert.ok(await page.locator('#engineering-export').isDisabled());
  pass('Explicit sample button loads three independent inputs and visibly identifies synthetic data');

  await page.locator('#engineering-run').click();
  await page.waitForFunction(()=>!document.querySelector('#engineering-export').disabled);
  await page.waitForFunction(()=>!document.querySelector('#engineering-print').disabled);
  assert.equal(await page.locator('#engineering-results [data-status=calculated]').count(),3);
  assert.equal(await page.locator('#engineering-results').getByText('独立计算：与已载入模型未建立构件或空间关联。',{exact:true}).count(),3);
  assert.equal(await page.locator('#engineering-issues [data-status=pass]').count(),4);
  assert.equal(await page.locator('.engineering-coverage-card').count(),10);
  pass('Actual frame3d and both energy tasks calculate; four synthetic checks and ten discipline coverage cards render');

  const metrics=await page.locator('#engineering-metrics').textContent();
  assert.match(metrics,/已完成计算3/);assert.match(metrics,/数值检查通过4/);assert.match(metrics,/待补成果33/);
  pass('Completed calculations remain separate from 33 unfinished deliverable families');
  await page.screenshot({path:path.join(out,'desktop-sample.png'),fullPage:true});

  const waitDownload=page.waitForEvent('download');await page.locator('#engineering-export').click();
  const download=await waitDownload,zipPath=path.join(out,'browser-engineering-delivery.zip');await download.saveAs(zipPath);
  const zip=fs.readFileSync(zipPath);assert.equal(zip.subarray(0,4).toString('hex'),'504b0304');
  const fileList=await page.locator('#engineering-files').textContent(),fileCount=Number(fileList.match(/本次导出 (\d+) 个文件/)[1]);
  assert.ok(fileCount>30);assert.ok(fileList.includes('.ifc'));assert.ok(fileList.includes('.dxf'));assert.ok(fileList.includes('calculation-book.html'));
  report.delivery={fileCount,zipBytes:zip.length,sha256:sha(zip)};
  pass('Browser exports actual CAD/BIM/three-calculation-book package',report.delivery);

  await page.locator('#engineering-basis-source').fill('合成输入变更：需要重新核对。');
  assert.ok(await page.locator('#engineering-export').isDisabled());assert.ok(await page.locator('#engineering-print').isDisabled());assert.ok(await page.locator('#engineering-report-panel').isHidden());
  pass('Editing sample basis immediately revokes prior ZIP and report');

  await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(out,'mobile-sample.png'),fullPage:true});
  const dimensions=await page.evaluate(()=>({scrollWidth:document.documentElement.scrollWidth,viewportWidth:innerWidth}));
  assert.ok(dimensions.scrollWidth<=dimensions.viewportWidth);pass('390px mobile layout remains within viewport',dimensions);
  assert.deepEqual(report.errors,[]);assert.ok(report.requests.every(r=>r.method==='GET'));
  pass('No page exceptions or network inference requests');report.status='passed';
}catch(error){report.status='failed';report.failure=error.stack;throw error;}
finally{
  report.finishedAt=new Date().toISOString();fs.writeFileSync(path.join(out,'checks.json'),JSON.stringify(report,null,2)+'\n');
  if(browser)await browser.close();if(server.listening)await new Promise(resolve=>server.close(resolve));
  console.log(JSON.stringify({status:report.status,checks:report.checks.length,delivery:report.delivery,report:path.join(out,'checks.json')}));
}
