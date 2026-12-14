const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'../../../../dist');
if (!process.argv[2]) throw new Error('Supply an empty output directory for the clinic downloads');
const [dir,modelPath,inputPath]=process.argv.slice(2).map(p=>path.resolve(p));
await fs.mkdir(dir,{recursive:true});
if ((await fs.readdir(dir)).length) throw new Error('The output directory already contains files');

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try {
 const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
 context.setDefaultTimeout(12000);
 const origin='http://127.0.0.1:18271';
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.protocol==='blob:')return route.continue();
  if(url.origin!==origin)return route.abort();
  const filename=path.resolve(root,'.'+decodeURIComponent(url.pathname));
  if(!filename.startsWith(root+'/'))return route.abort();
  const mime={'.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.html':'text/html','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
  try{
    const body=await fs.readFile(filename);
    await route.fulfill({body,contentType:mime[path.extname(filename)]??'application/octet-stream'});}
  catch{await route.fulfill({status:404,body:''});}
 });
 const page=await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/design-production.html');
 await page.locator('#production-run:not([disabled])').waitFor();
 const model=JSON.parse(await fs.readFile(modelPath)),input=JSON.parse(await fs.readFile(inputPath));
 const alias=await page.evaluate(async model=>{
   const {openBuildingLibrary}=await import('/core/building-library.js');
   const {openPlatformProjectLibrary}=await import('/core/platform-project.js');
   const b=await openBuildingLibrary(),library=await openPlatformProjectLibrary();
   try{
     const record=await b.create(model);
     const project=await library.ensureProjectForAlias({kind:'building',id:record.id,scope:'local'},{name:model.name});
     return [project.id,record.id];
   }finally{b.close();library.close();}
 },model);
 const address=origin+'/design-production.html?platformProject='+encodeURIComponent(alias[0])+'&project='+encodeURIComponent(alias[1]);
 await page.goto(address);
 const selector=page.locator('#finish-room-choice');
 await selector.waitFor();
 assert.deepEqual(await selector.locator('option').evaluateAll(rows=>rows.map(o=>o.value)),['','CLINIC-2C06']);
 await selector.selectOption('CLINIC-2C06');await page.locator('[data-room-finish]').click();
 const task=page.locator('#production-tasks [data-task]').first();await task.waitFor();
 const editor=task.locator('[data-task-field="input"]'),draft=JSON.parse(await editor.inputValue());
 assert.equal(draft.horizontalFinish.expectedProjectSHA256,input.horizontalFinish.expectedProjectSHA256);
 await editor.fill(JSON.stringify(input));await page.locator('#production-run').click();
 await page.waitForFunction(()=>!document.querySelector('#production-report').disabled);
 async function exportResult(name){
   const pending=page.waitForEvent('download');await page.locator('#production-export').click();
   const dl=await pending;await dl.saveAs(path.join(dir,name+'.zip'));assert.equal(await dl.failure(),null);
 }
 await exportResult('received');
 await page.goto(address);await page.locator('#production-restore').click();
 await page.waitForFunction(()=>document.querySelector('#production-save-state').textContent.includes('已恢复'));
 await page.locator('#production-run').click();await page.waitForFunction(()=>!document.querySelector('#production-report').disabled);
 await exportResult('reopened');assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(dir,'browser.json'),JSON.stringify({browser:browser.version(),nativeProjectId:model.id,revision:model.revision,
   room:'CLINIC-2C06',currentDigest:draft.horizontalFinish.expectedProjectSHA256,nonrectangularRoomsExcluded:6,restored:true,pageErrors:errors},null,2)+'\n');
}finally{await browser.close();}
