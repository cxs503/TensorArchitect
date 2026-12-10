const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
const overlapRestore=process.argv.includes('--overlap-restore');
const root=path.resolve(import.meta.dirname,'../../../../dist');
if (!process.argv[2]) throw new Error('Supply an empty output directory for the synthetic downloads');
const dir=path.resolve(process.argv[2]);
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
    let body=await fs.readFile(filename);
    // In the optional timing regression, pause only the first model read after
    // the final reload. The underlying library, snapshot and CAS are unchanged.
    if(overlapRestore&&url.pathname==='/core/project/browser-context.js'){
      const module=body.toString();
      assert.ok(module.includes('export async function loadProjectModel('));
      body=module.replace('export async function loadProjectModel(','async function readSavedModel(')+
        '\nexport async function loadProjectModel(...args){ const wait=globalThis.__holdModel; if(wait){globalThis.__holdModel=false;await new Promise(r=>globalThis.__releaseFirstModel=r);} const value=await readSavedModel(...args);if(wait)globalThis.__modelReturned=true;return value;}';
    }
    await route.fulfill({body,contentType:mime[path.extname(filename)]??'application/octet-stream'});}
  catch{await route.fulfill({status:404,body:''});}
 });
 const page=await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/design-production.html');
 await page.locator('#production-run:not([disabled])').waitFor();
 const ids=await page.evaluate(async()=>{
  const {createBuildingProject}=await import('/core/building-project.js');
  const {openBuildingLibrary}=await import('/core/building-library.js');
  const {openPlatformProjectLibrary}=await import('/core/platform-project.js');
  const model=createBuildingProject({name:'公开合成完成面验证',floorCount:1});
  model.spaces=[{...model.spaces[0],id:'ROOM1',name:'合成办公室',levelId:model.levels[0].id,x:2,y:3,width:6,depth:4}];
  const b=await openBuildingLibrary(),p=await openPlatformProjectLibrary();
  try{const m=await b.create(model),proj=await p.ensureProjectForAlias({kind:'building',id:m.id,scope:'local'},{name:model.name});return [proj.id,m.id];}
  finally{b.close();p.close();}
 });
 const url=origin+'/design-production.html?platformProject='+encodeURIComponent(ids[0])+'&project='+encodeURIComponent(ids[1]);
 await page.goto(url);
 const roomSelect=page.locator('#finish-room-choice');
 const choose=async()=>{await roomSelect.selectOption('ROOM1');await page.locator('[data-room-finish]').click();};
 await choose();
 const task=page.locator('#production-tasks [data-task]').first();
 await task.waitFor();
 const run=async()=>{await page.locator('#production-run').click();await page.waitForFunction(()=>!document.querySelector('#production-report').disabled);};
 const download=async name=>{const pending=page.waitForEvent('download');await page.locator('#production-export').click();const file=await pending;await file.saveAs(dir+'/'+name+'.zip');assert.equal(await file.failure(),null);};
 await run();
 assert.ok((await task.locator('[data-task-status]').textContent()).includes('阻断'));
 const editor=task.locator('[data-task-field="input"]');
 const input=JSON.parse(await editor.inputValue());
 const source='公开合成工程的装修条件及清单报价';
 const rate=value=>({value,source,region:'合成地区',date:'2026-12-10'});
 const face=(offsetM,id,x,y,width,depth,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,
     exclusions:[{id,x,y,width,depth,source}],rate:rate(value)});
 input.horizontalFinish.currency='CNY';
 input.horizontalFinish.selections=[{spaceId:'ROOM1',floor:face(.05,'F',1,1,2,1,80),ceiling:face(2.8,'C',2,2,1,1,100),requiredClearHeightM:2.7,clearHeightSource:source}];
 await editor.fill(JSON.stringify(input)); await run();await download('before');
 await choose();
 assert.equal(await page.locator('#production-tasks [data-task]').count(),1);
 await page.evaluate(async id=>{
  const {openBuildingLibrary}=await import('/core/building-library.js');const b=await openBuildingLibrary();
  try{const record=await b.get(id);record.project.spaces[0].width=7;record.project.revision++;await b.save(id,record.project,{expectedRevision:record.revision});}
  finally{b.close();}
 },ids[1]);
 const staleDownloads=[];
 const track=file=>staleDownloads.push(file);page.on('download',track);
 await page.locator('#production-export').click();
 await page.waitForFunction(()=>document.querySelector('#production-error').textContent.match(/版本|模型|内容|BIM/));
 assert.equal(staleDownloads.length,0);page.off('download',track);
 await page.locator('#production-rebind').click();await page.waitForFunction(()=>document.querySelector('#production-notice').textContent.includes('显式接续'));
 await run();
 assert.ok((await task.locator('[data-task-status]').textContent()).includes('阻断'));
 await choose();await run();await download('changed');
 if(overlapRestore)await page.addInitScript(()=>{globalThis.__holdModel=true;});
 await page.goto(url);
 if(overlapRestore)await page.waitForFunction(()=>typeof globalThis.__releaseFirstModel==='function');
 await page.locator('#production-restore').click();
 await page.waitForFunction(()=>document.querySelector('#production-save-state').textContent.includes('已恢复'));
 if(overlapRestore){
  await page.evaluate(()=>globalThis.__releaseFirstModel());
  await page.waitForFunction(()=>globalThis.__modelReturned);
 }
 await run();await download('restored');
 assert.deepEqual(errors,[]);
 const receipt={overlapRestore,engine:browser.version(),downloads:['before','changed','restored'],project:ids[0],document:ids[1],initialMissingDataBlocked:true,duplicateTasks:0,staleDownloads:0,oldResultBlockedAfterGenericRebind:true,pageErrors:errors};
 await fs.writeFile(dir+'/browser.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));
}catch(error){console.error(error);process.exitCode=1;}finally{await browser.close();}
