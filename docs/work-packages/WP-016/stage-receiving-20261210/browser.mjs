/** Run with the original synthetic room workspace, a folder of historical ZIPs and a fresh output path. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [workspacePath,inputs,output]=process.argv.slice(2);
const root=path.resolve(import.meta.dirname,'../../../../dist');
const original=JSON.parse(await fs.readFile(workspacePath));
await fs.mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const origin='http://127.0.0.1:18361', errors=[];
const hash=b=>createHash('sha256').update(b).digest('hex');
async function open(){
 const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.protocol==='blob:')return route.continue();
  if(url.origin!==origin)return route.abort();
  const file=path.resolve(root,'.'+decodeURIComponent(url.pathname));
  if(!file.startsWith(root+'/'))return route.abort();
  try{await route.fulfill({body:await fs.readFile(file),contentType:({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml','.json':'application/json'})[path.extname(file)]??'application/octet-stream'});}
  catch{await route.fulfill({status:404,body:''});}
 });
 const page=await context.newPage();page.on('pageerror',err=>errors.push(err.message));
 await page.goto(origin+'/design-production.html');await page.locator('#production-run:enabled').waitFor();return page;
}
try{
 const sender=await open();
 const ids=await sender.evaluate(async model=>{
  const {openBuildingLibrary}=await import('/core/building-library.js');
  const {openPlatformProjectLibrary}=await import('/core/platform-project.js');
  const b=await openBuildingLibrary(),p=await openPlatformProjectLibrary();
  try{const doc=await b.create(model),proj=await p.ensureProjectForAlias({kind:'building',id:doc.id,scope:'local'},{name:model.name});return [proj.id,doc.id];}
  finally{b.close();p.close();}
 },original.project);
 await sender.goto(origin+'/design-production.html?platformProject='+ids[0]+'&project='+ids[1]);
 await sender.locator('#finish-room-choice').selectOption('ROOM1');
 await sender.locator('[data-room-finish]').click();
 const issued=[];
 for(const [label,offset] of [['issued-A',0.05],['issued-B',0.11]]){
  const editor=sender.locator('#production-tasks [data-task-field="input"]').first();
  await editor.waitFor({state:'attached'});
  const input=JSON.parse(await editor.inputValue());
  input.horizontalFinish=structuredClone(original.tasks[0].input.horizontalFinish);
  input.horizontalFinish.selections[0].floor.offsetM=offset;
  await editor.evaluate((element,value)=>{
   element.closest('details').open=true;
   element.value=value;
   element.dispatchEvent(new Event('input',{bubbles:true}));
  },JSON.stringify(input));
  await sender.locator('#production-run').click();
  await sender.locator('#production-export:enabled').waitFor();
  const pending=sender.waitForEvent('download');await sender.locator('#production-export').click();
  const dl=await pending;await dl.saveAs(path.join(output,label+'.zip'));
  const summary=await sender.locator('#production-files .production-file-summary').innerText();
  const sha256=summary.match(/SHA-256[：:]\s*([a-f0-9]{64})/)[1];
  assert.equal(hash(await fs.readFile(path.join(output,label+'.zip'))),sha256);
  issued.push({file:label+'.zip',sha256,source:'sender-export-display',project:ids[0],document:ids[1]});
 }
 await fs.writeFile(path.join(output,'issued.json'),JSON.stringify(issued,null,2)+'\n');
 const {readStageDeliveryMembers}=await import(path.join(root,'core/project-intake-archive.js'));
 const sheetPage=await sender.context().newPage();
 for(const item of issued){
  const members=await readStageDeliveryMembers(await fs.readFile(path.join(output,item.file)));
  const sheets=JSON.parse(new TextDecoder().decode(members.get('drawing-index.json')));
  const section=sheets.find(sheet=>sheet.sourceReferences.some(r=>r.diagramId==='finish-elevations'));
  const svg=new TextDecoder().decode(members.get(section.svg));
  await sheetPage.setContent('<style>@page{size:420mm 297mm;margin:0}body{margin:0}svg{display:block}</style>'+svg);
  await sheetPage.pdf({path:path.join(output,item.file.replace('.zip','-section.pdf')),preferCSSPageSize:true,printBackground:true});
 }
 await sheetPage.close();
 const receiver=await open();await receiver.locator('#stage-receiving summary').click();
 const field=receiver.locator('#stage-receive-file'),expected=receiver.locator('#stage-receive-hash');
 const check=receiver.locator('#stage-receive-check'),save=receiver.locator('#stage-receive-save');
 const historical=JSON.parse(await fs.readFile(path.join(inputs,'sources.json')));
 const all=[...issued,...historical], receipts=[];
 for(const item of all){
  const source=issued.includes(item)?output:inputs;
  await field.setInputFiles(path.join(source,item.file));await expected.fill(item.sha256);
  assert.equal(await save.isDisabled(),true);
  await check.click();await receiver.locator('#stage-receive-save:enabled').waitFor();
  const receivedText=await receiver.locator('#stage-receive-status').innerText();
  if(item.file==='issued-B.zip')assert.match(receivedText,/需修正的任务 1 项/);
  if(item.file==='review-before-stage.zip')assert.match(receivedText,/旧版目录未列校审意见/);
  const pending=receiver.waitForEvent('download');await save.click();const dl=await pending;
  const receiptPath=path.join(output,item.file.slice(0,-4)+'.receipt.json');await dl.saveAs(receiptPath);
  const receipt=JSON.parse(await fs.readFile(receiptPath));assert.equal(receipt.archiveSHA256,item.sha256);
  assert.equal(receipt.project.id,item.project);assert.equal(receipt.professionalReceipt,false);
  receipts.push({file:item.file,memberCount:receipt.memberCount,drawings:receipt.drawingCount,productionRevision:receipt.production.revision});
 }
 await field.setInputFiles(path.join(output,issued[1].file));await expected.fill(issued[0].sha256);await check.click();
 await receiver.waitForFunction(()=>document.querySelector('#stage-receive-status').textContent.includes('不符'));assert.equal(await save.isDisabled(),true);
 await expected.fill('');await check.click();await receiver.locator('#stage-receive-save:enabled').waitFor();
 assert.match(await receiver.locator('#stage-receive-status').innerText(),/发布方版本待核对/);
 await expected.fill(issued[1].sha256);assert.equal(await save.isDisabled(),true);
 assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(output,'browser.json'),JSON.stringify({browser:browser.version(),sourceProject:ids[0],sourceDocument:ids[1],freshReceivingContext:true,
  received:receipts,wrongVersionRejected:true,missingSenderDigestDistinguished:true,previousReceiptInvalidated:true,pageErrors:errors,professionalReceipt:false},null,2)+'\n');
 console.log('Received',receipts.length,'original deliveries in an independent browser context.');
}finally{await browser.close();}
