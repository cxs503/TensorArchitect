/** Real browser acceptance, intentionally separate from the default Node suite.
 * BIM_PLAYWRIGHT_MODULE may point to an installed Playwright module. Optional
 * BIM_CHROMIUM_MODULE supplies a packaged Chromium executable for CI.
 * Run: node tests/bim-browser-qa.mjs [--output-dir /absolute/path]
 */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const args=process.argv.slice(2),argument=name=>args.includes(name)?args[args.indexOf(name)+1]:null;
const output=path.resolve(argument('--output-dir')||path.join(root,'artifacts/bim-browser'));
const recordPath=argument('--record')?path.resolve(argument('--record')):null;
const startedAt=new Date().toISOString(),checks=[],errors=[];
const digest=value=>createHash('sha256').update(value).digest('hex');
async function runtimeEvidence(){
  const walk=async directory=>{const items=await readdir(directory,{withFileTypes:true});return (await Promise.all(items.map(item=>item.isDirectory()?walk(path.join(directory,item.name)):[path.join(directory,item.name)]))).flat();};
  const files=[...await walk(path.join(root,'dist')),...await walk(path.join(root,'server'))].filter(file=>/\.(?:js|html|css|wasm)$/.test(file)&&!/[\\/](?:downloads|docs)[\\/]/.test(file)&&!file.includes(path.join('dist','server')+path.sep)).sort();
  const hashes=Object.fromEntries(await Promise.all(files.map(async file=>[path.relative(root,file).replaceAll(path.sep,'/'),digest(await readFile(file))])));
  return {sourceHashes:hashes,sourceContentSHA256:digest(JSON.stringify(hashes))};
}
const startingSource=await runtimeEvidence();
await mkdir(output,{recursive:true});
const playwright=await import(process.env.BIM_PLAYWRIGHT_MODULE||'playwright');
const launch={headless:true,args:['--no-sandbox']};
if(process.env.BIM_CHROMIUM_MODULE){const {default:chromium}=await import(process.env.BIM_CHROMIUM_MODULE);launch.executablePath=await chromium.executablePath();launch.args=chromium.args;}
const port=Number(process.env.BIM_QA_PORT||5197),base='http://127.0.0.1:'+port;
const server=spawn(process.execPath,['scripts/devserver.mjs','--host','127.0.0.1','--port',String(port)],{cwd:root,stdio:['ignore','pipe','pipe']});
await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('Local server did not start')),10000);server.stdout.once('data',()=>{clearTimeout(timeout);resolve();});server.once('error',reject);server.once('exit',code=>{if(code)reject(new Error('Local server exited: '+code));});});
const browser=await playwright.chromium.launch(launch);
const check=(name,details={})=>{checks.push({name,status:'passed',...details});console.log('PASS '+name);};
const readProject=page=>page.evaluate(async()=>{
  const {openBuildingLibrary}=await import('./core/building-library.js'),library=await openBuildingLibrary();
  try{return (await library.get(new URL(location.href).searchParams.get('project'))).project;}finally{library.close();}
});
const expectNoError=async page=>assert.equal(await page.locator('#error-banner').isVisible(),false,await page.locator('#error-banner').textContent());
const saved=async page=>{await page.waitForFunction(()=>document.getElementById('save-status').textContent.startsWith('已保存到本机'));await expectNoError(page);};
const waitProject=async(page,predicate,arg)=>{
  for(let i=0;i<60;i++){const project=await readProject(page);if(predicate(project,arg))return project;await page.waitForTimeout(100);}
  throw new Error('Expected project state was not persisted');
};
async function download(page,selector,name){const pending=page.waitForEvent('download');await page.locator(selector).click();const file=await pending,target=path.join(output,name||file.suggestedFilename());await file.saveAs(target);return {path:target,bytes:await readFile(target)};}
const monitor=page=>{page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept());page.setDefaultTimeout(15000);};
async function screenshot(page,name){await page.locator('#toast').waitFor({state:'hidden',timeout:6000});await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(output,name),fullPage:true});}
let result={};
try{
  const context=await browser.newContext({viewport:{width:1512,height:1000},acceptDownloads:true});
  const page=await context.newPage();monitor(page);
  await page.goto(base+'/bim.html');await page.locator('[data-select-object]').first().waitFor();await saved(page);
  const initial=await readProject(page);assert.equal(initial.schemaVersion,2);assert.ok(initial.bim.elements.length>30);
  assert.equal(await page.locator('[data-select-object]').count(),130);check('desktop initial model and persisted demo',{objects:130});
  await page.locator('#category-filter').selectOption('column');assert.equal(await page.locator('[data-select-object]').count(),16);
  await page.locator('#add-kind').selectOption('column');await page.locator('#add-element').click();
  const addedId=await page.locator('#selection-id').textContent();assert.ok(addedId.startsWith('E-'));
  await page.locator('#object-form [name=name]').fill('浏览器验收柱');
  await page.locator('#level-filter').selectOption('L01');
  assert.equal(await page.locator('#object-form [name=name]').inputValue(),'浏览器验收柱','filters preserve raw object form input');
  await page.locator('#object-form [name=x]').fill('5.25');await page.locator('#object-form [name=y]').fill('6.2');await page.locator('#object-form [name=height]').fill('2.7');await page.locator('#object-form [name=rotation]').fill('12');
  await page.locator('#object-form [name=materialId]').selectOption('MAT-CONCRETE');
  await page.locator('#object-form button[type=submit]').click();
  await waitProject(page,(p,id)=>p.bim.elements.find(e=>e.id===id)?.name==='浏览器验收柱',addedId);await saved(page);
  check('native column CRUD, form draft survives filter, and material assignment');
  await page.locator('#object-form [name=width]').fill('-1');await page.locator('#object-form button[type=submit]').click();await page.locator('#error-banner').waitFor({state:'visible'});
  assert.equal((await readProject(page)).bim.elements.find(e=>e.id===addedId).geometry.width,.4);assert.equal(await page.locator('#object-form [name=width]').inputValue(),'-1');
  await page.locator('#object-form [name=width]').fill('.4');await page.locator('#object-form button[type=submit]').click();await saved(page);check('invalid dimensions fail atomically and retain input');
  await page.locator('#property-form [name=setName]').fill('Pset_BrowserAcceptance');await page.locator('#property-form [name=name]').fill('FireRating');await page.locator('#property-form [name=type]').selectOption('text');await page.locator('#property-form [name=value]').fill('2 h');await page.locator('#property-form button[type=submit]').click();
  await waitProject(page,(p,id)=>p.bim.elements.find(e=>e.id===id)?.properties.some(v=>v.name==='FireRating'&&v.value==='2 h'),addedId);await saved(page);check('typed instance information persists');
  await page.locator('[data-page=information]').click();await page.locator('[data-select-material=MAT-CONCRETE]').click();await page.locator('#material-form [name=unitCost]').fill('777');await page.locator('#material-form button[type=submit]').click();
  await waitProject(page,p=>p.bim.materials.find(m=>m.id==='MAT-CONCRETE').unitCost===777);await saved(page);
  await page.locator('#undo').click();await waitProject(page,p=>p.bim.materials.find(m=>m.id==='MAT-CONCRETE').unitCost===480);
  await page.locator('#redo').click();await waitProject(page,p=>p.bim.materials.find(m=>m.id==='MAT-CONCRETE').unitCost===777);check('shared material pricing and document undo redo');
  await page.locator('[data-page=quantities]').click();await page.locator('#quantity-category').selectOption('column');
  const quantityRow=page.locator('#quantity-table tr').filter({hasText:'浏览器验收柱'});assert.ok((await quantityRow.textContent()).includes('0.432'));assert.ok((await quantityRow.textContent()).includes('335.66'));
  const csv=await download(page,'#export-quantities','quantities.csv');assert.ok(csv.bytes.toString('utf8').includes('浏览器验收柱'));check('analytical quantity and input-rate amount appear in schedule',{netVolume:.432,cost:335.664});
  await page.locator('[data-page=information]').click();await page.locator('#new-material').click();await page.locator('#material-form [name=name]').fill('验收材料');await page.locator('#material-form [name=density]').fill('2500');await page.locator('#material-form [name=unitCost]').fill('100');await page.locator('#material-form button[type=submit]').click();
  const materialProject=await waitProject(page,p=>p.bim.materials.some(m=>m.name==='验收材料')),materialId=materialProject.bim.materials.find(m=>m.name==='验收材料').id;
  await page.locator('#new-type').click();await page.locator('#type-form [name=name]').fill('验收柱类型');await page.locator('#type-form [name=materialId]').selectOption(materialId);await page.locator('[data-add-type-property]').click();await page.locator('#type-form [name^=pset-]').fill('Pset_AcceptanceType');await page.locator('#type-form [name^=pname-]').fill('ResistanceHours');await page.locator('#type-form [name^=ptype-]').selectOption('number');await page.locator('#type-form [name^=pvalue-]').fill('2');await page.locator('#type-form [name^=punit-]').fill('h');await page.locator('#type-form button[type=submit]').click();
  const typedProject=await waitProject(page,p=>p.bim.types.some(t=>t.name==='验收柱类型')),typeId=typedProject.bim.types.find(t=>t.name==='验收柱类型').id;
  assert.equal(typedProject.bim.types.find(t=>t.id===typeId).properties[0].value,2);
  await page.locator('#new-system-form [name=name]').fill('验收送风系统');await page.locator('#new-system-form button[type=submit]').click();await waitProject(page,p=>p.bim.systems.some(s=>s.name==='验收送风系统'));
  await page.locator('[data-page=model]').click();await page.locator('#object-form [name=typeId]').selectOption(typeId);await page.locator('#object-form [name=materialId]').selectOption('');await page.locator('#object-form button[type=submit]').click();await waitProject(page,(p,id)=>p.bim.elements.find(e=>e.id===id).typeId===typeId,addedId);assert.ok((await page.locator('#property-list').textContent()).includes('ResistanceHours'));check('material, type properties and system editors feed the same model');
  await page.locator('[data-page=model]').click();await page.locator('#category-filter').selectOption('');await page.locator('#level-filter').selectOption('L02');await page.locator('[data-view=plan]').click();
  await screenshot(page,'desktop-plan.png');
  await page.locator('#level-filter').selectOption('');await page.locator('[data-view=section]').click();await page.locator('#section-axis').selectOption('z');await page.locator('#section-position').fill('3.2');await page.locator('#section-position').dispatchEvent('input');
  await screenshot(page,'desktop-section.png');
  await page.locator('#discipline-filter').selectOption('mechanical');assert.ok(await page.locator('[data-select-object]').count()>0);assert.equal(await page.locator('[data-select-object]').filter({hasText:'验收柱'}).count(),0);
  await page.locator('#discipline-filter').selectOption('');check('3D, upper-floor plan, real cut, discipline and category filters');
  await page.locator('[data-page=coordination]').click();await page.locator('[data-clash-issue]').first().waitFor();
  const collision=page.locator('.check-card').filter({hasText:'风管'}).filter({hasText:'梁'}).first();await collision.locator('[data-clash-issue]').click();
  await waitProject(page,p=>p.bim.issues.length===1);await page.locator('[data-issue-status]').first().selectOption('resolved');
  await waitProject(page,p=>p.bim.issues[0].status==='resolved');await page.locator('[data-issue-field=assignedTo]').first().fill('协调验收');await page.locator('[data-issue-field=assignedTo]').first().press('Tab');
  await waitProject(page,p=>p.bim.issues[0].assignedTo==='协调验收');await page.locator('[data-comment-issue] input').first().fill('已调整吊顶协调预留');await page.locator('[data-comment-issue] button').first().click();await waitProject(page,p=>p.bim.issues[0].comments.length===1);
  await screenshot(page,'desktop-coordination.png');check('actual beam duct clash becomes a persistent resolved issue with owner and comment');
  await page.locator('[data-page=delivery]').click();await page.locator('#version-name').fill('浏览器协调基线');await page.locator('#version-form button').click();await waitProject(page,p=>p.versions.length===1);
  await page.locator('[data-page=model]').click();await page.locator('#object-search').fill('浏览器验收柱');await page.locator('[data-select-object]').first().click();await page.locator('#object-form [name=height]').fill('3.1');await page.locator('#object-form button[type=submit]').click();await waitProject(page,(p,id)=>p.bim.elements.find(e=>e.id===id).geometry.height===3.1,addedId);
  await page.locator('#delete-element').click();await waitProject(page,(p,id)=>!p.bim.elements.some(e=>e.id===id),addedId);await page.locator('#bim-canvas').focus();await page.keyboard.press('Control+z');await waitProject(page,(p,id)=>p.bim.elements.some(e=>e.id===id),addedId);
  await page.locator('[data-page=delivery]').click();const versionId=(await readProject(page)).versions[0].id;await page.locator('#compare-version').selectOption(versionId);assert.ok((await page.locator('#version-diff').textContent()).includes('浏览器验收柱'));check('named version difference, delete, and keyboard undo preserve complete BIM');
  const json=await download(page,'#export-json','project.json');const native=JSON.parse(json.bytes.toString('utf8'));assert.equal(native.bim.elements.find(e=>e.id===addedId).geometry.height,3.1);
  const ifc=await download(page,'#export-ifc','model.ifc');assert.ok(ifc.bytes.toString('utf8').includes('IFCPIPESEGMENT'));assert.ok(ifc.bytes.toString('utf8').includes('IFCMATERIAL'));
  const bcf=await download(page,'#export-bcf','issues.bcfzip');assert.equal(bcf.bytes.readUInt16LE(0),0x4b50);
  const archive=await download(page,'#export-bundle','delivery.zip');assert.equal(archive.bytes.readUInt16LE(0),0x4b50);
  const svg=await download(page,'#export-drawing-svg','drawing.svg');assert.ok(svg.bytes.toString('utf8').includes('<svg'));
  const dxf=await download(page,'#export-drawing-dxf','drawing.dxf');assert.ok(dxf.bytes.toString('utf8').includes('SECTION'));
  check('JSON IFC BCF ZIP CSV SVG and DXF are real downloadable files',{bytes:{json:json.bytes.length,ifc:ifc.bytes.length,bcf:bcf.bytes.length,archive:archive.bytes.length,svg:svg.bytes.length,dxf:dxf.bytes.length}});
  await page.locator('#file-input').setInputFiles({name:'issues.bcfzip',mimeType:'application/zip',buffer:bcf.bytes});await page.locator('#import-report').waitFor({state:'visible'});await saved(page);assert.equal((await readProject(page)).bim.issues.length,1);
  const previousId=new URL(page.url()).searchParams.get('project');await page.locator('#file-input').setInputFiles({name:'model.ifc',mimeType:'application/x-step',buffer:ifc.bytes});await page.waitForFunction(id=>new URL(location.href).searchParams.get('project')!==id,previousId);await saved(page);assert.equal((await readProject(page)).bim.elements.find(e=>e.id===addedId).geometry.height,3.1);
  await page.locator('#file-input').setInputFiles({name:'project.json',mimeType:'application/json',buffer:json.bytes});await page.waitForTimeout(500);await saved(page);assert.equal((await readProject(page)).bim.issues[0].status,'resolved');
  check('BCF merge and IFC native roundtrip then JSON restore preserve model and issues');
  await page.reload();await page.locator('[data-select-object]').first().waitFor();await saved(page);assert.equal((await readProject(page)).bim.elements.find(e=>e.id===addedId).properties[0].value,'2 h');check('full reload reads persisted BIM information');
  const bimUrl=page.url();await page.locator('#building-link').click();await page.locator('#bim-handoff-notice').waitFor({state:'visible'});const handoff=await page.locator('#bim-handoff-notice a').getAttribute('href');assert.ok(handoff.includes(new URL(bimUrl).searchParams.get('project')));await page.locator('#bim-handoff-notice a').click();await page.locator('[data-select-object]').first().waitFor();await saved(page);check('legacy building workbench links to the same complete BIM document');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.locator('[data-view=section]').click();await page.locator('#section-position').fill('3.2');await page.locator('#section-position').dispatchEvent('input');await page.locator('#bim-canvas').focus();await page.keyboard.press('+');await page.keyboard.press('+');await screenshot(page,'desktop-final.png');
  await context.close();
  const mobileContext=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,acceptDownloads:true});
  const mobile=await mobileContext.newPage();monitor(mobile);await mobile.goto(base+'/bim.html');await mobile.locator('[data-select-object]').first().waitFor();await saved(mobile);
  assert.ok(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'mobile model must not overflow horizontally');
  assert.ok((await mobile.locator('#add-element').boundingBox()).height<60,'mobile add control must not stretch to the object tree height');
  assert.equal(await mobile.locator('#object-form').evaluate(form=>getComputedStyle(form).display),'block','legacy media rules must not split the BIM form');
  await mobile.locator('[data-view=plan]').click();await mobile.locator('#add-kind').selectOption('equipment');await mobile.locator('#add-element').click();
  const mobileId=await mobile.locator('#selection-id').textContent();await mobile.locator('#object-form [name=name]').fill('移动端设备');await mobile.locator('#object-form button[type=submit]').click();await waitProject(mobile,(p,id)=>p.bim.elements.find(e=>e.id===id).name==='移动端设备',mobileId);
  await screenshot(mobile,'mobile-model.png');
  await mobile.locator('[data-page=quantities]').click();assert.ok(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'mobile quantity table scrolls inside its container');await screenshot(mobile,'mobile-quantities.png');
  check('390px mobile views, authoring, save, and contained schedule scrolling');await mobileContext.close();
  assert.deepEqual(errors,[],'no uncaught browser errors');
  const finalSource=await runtimeEvidence(),sourceChangedDuringRun=startingSource.sourceContentSHA256!==finalSource.sourceContentSHA256;
  result={version:JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version,status:sourceChangedDuringRun?'passed-source-changed':'passed',startedAt,finishedAt:new Date().toISOString(),browser:browser.version(),viewports:[{width:1512,height:1000},{width:390,height:844}],checks,errors,...startingSource,sourceChangedDuringRun,observedFinalSourceContentSHA256:finalSource.sourceContentSHA256,screenshots:['desktop-plan.png','desktop-section.png','desktop-coordination.png','desktop-final.png','mobile-model.png','mobile-quantities.png'],limitations:['Local browser QA, not a deployed production session.','Native IFC roundtrip and BCF application flow; independent format validation runs separately.']};
  await writeFile(path.join(output,'report.json'),JSON.stringify(result,null,2)+'\n');if(recordPath){await mkdir(path.dirname(recordPath),{recursive:true});await writeFile(recordPath,JSON.stringify(result,null,2)+'\n');}console.log(JSON.stringify({status:result.status,checks:checks.length,output}));
}catch(error){result={status:'failed',startedAt,finishedAt:new Date().toISOString(),checks,errors,error:error.stack};await writeFile(path.join(output,'report.json'),JSON.stringify(result,null,2)+'\n');throw error;}
finally{await browser.close();server.kill();}
