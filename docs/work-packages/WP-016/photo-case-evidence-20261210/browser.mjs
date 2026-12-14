/** Replay the photo drawing transfer with three explicitly synthetic raster fixtures. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root=path.resolve(import.meta.dirname,'../../../../dist'), output=path.resolve(process.argv[2]);
await fs.mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const origin='http://127.0.0.1:18362', address=origin+'/photo-reconstruction.html', errors=[];
const hash=buffer=>createHash('sha256').update(buffer).digest('hex');
async function open() {
  const ctx=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
  await ctx.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.protocol==='blob:')return route.continue();
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/fixture')return route.fulfill({contentType:'text/html',body:'<title>Local replay</title>'});
    if(url.pathname.startsWith('/api/'))return route.fulfill({contentType:'application/json',body:'{"configured":false}'});
    const file=path.resolve(root,'.'+decodeURIComponent(url.pathname));
    if(!file.startsWith(root+'/'))return route.abort();
    try{await route.fulfill({body:await fs.readFile(file),contentType:({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml','.json':'application/json'})[path.extname(file)]??'application/octet-stream'});}
    catch{await route.fulfill({status:404,body:''});}
  });
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>dialog.accept());await page.goto(origin+'/fixture');return page;
}
async function ready(page){
  await page.waitForFunction(()=>document.querySelector('#photo-evidence-count')?.textContent.includes('张已关联') && document.querySelector('#photo-vision-state')?.textContent.includes('在线照片'));
}
async function counts(page,expected){await page.waitForFunction(text=>document.querySelector('#photo-evidence-count').textContent===text,expected+' 张已关联');}
async function keys(page){
  return page.evaluate(async()=>{
    const list=await indexedDB.databases();
    if(!list.some(db=>db.name==='tensorarchitect-photo-evidence-v1'))return [];
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open('tensorarchitect-photo-evidence-v1');
      req.onsuccess=()=>{const db=req.result,read=db.transaction('files').objectStore('files').getAllKeys();
        read.onsuccess=()=>{db.close();resolve(read.result.sort());}; read.onerror=()=>reject(read.error);};req.onerror=()=>reject(req.error);
    });
  });
}
async function take(page,selector,name){
  const pending=page.waitForEvent('download');await page.locator(selector).click();await (await pending).saveAs(path.join(output,name));
}
async function upload(page,buffer,name){
  await page.locator('#photo-files').setInputFiles({name,mimeType:'image/png',buffer});
  await page.waitForFunction(()=>!document.querySelector('#photo-files').disabled);
  await counts(page,'1 / 1');
}
async function preview(page,file){
  await page.locator('#photo-restore-project').setInputFiles(path.join(output,file));await page.locator('#photo-restore-preview').waitFor();
  return page.locator('#photo-restore-description').innerText();
}
async function activePhoto(page){
  return page.locator('#photo-evidence-list img').evaluate(async img=>{
    await img.decode();const bytes=await (await fetch(img.src)).arrayBuffer();
    const buf=await crypto.subtle.digest('SHA-256',bytes);
    return {width:img.naturalWidth,height:img.naturalHeight,sha256:Array.from(new Uint8Array(buf),x=>x.toString(16).padStart(2,'0')).join('')};
  });
}
try{
  const sender=await open();
  const generator=async(label,color)=>Buffer.from(await sender.evaluate(([label,color])=>{
    const c=document.createElement('canvas');c.width=448;c.height=240;const g=c.getContext('2d');
    g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.fillStyle=color;
    for(let i=0;i<5;i++)g.fillRect(40+i*65,145-i*18,65,32+i*18);
    g.font='bold 16px sans-serif';g.fillText('SYNTHETIC TEST IMAGE / '+label,20,30);return c.toDataURL('image/png').split(',')[1];
  },[label,color]),'base64');
  const [a,b,excluded]=await Promise.all([generator('R01','#295470'),generator('R02','#75613f'),generator('UNREFERENCED','#586a49')]);
  const owner=await sender.evaluate(async()=>{
    const lib=await (await import('/core/platform-project.js')).openPlatformProjectLibrary();
    try{return (await lib.create({name:'合成校验楼梯（参数待复测）'})).id;}finally{lib.close();}
  });
  await sender.goto(address+'?platformProject='+owner);await ready(sender);
  const remove=async()=>{await sender.getByRole('button',{name:'移除',exact:true}).click();await counts(sender,'0 / 0');};
  await upload(sender,excluded,'excluded.png');await remove();
  await upload(sender,a,'same.png');await sender.locator('#photo-build-drawings').click();
  await sender.waitForFunction(()=>document.querySelector('#photo-revision-count').textContent==='1 / 20');
  await remove();await upload(sender,b,'same.png');
  await sender.locator('[data-photo-tab=parameters]').click();
  for(const [key,value] of [['flightWidth','1600'],['totalRise','4480']])
    await sender.locator('[data-parameter-key="'+key+'"] [data-field=value]').fill(value);
  await sender.locator('#photo-parameters-form button[type=submit]').click();
  await sender.locator('#photo-drawing-note').fill('合成校验：调整总高与梯段几何宽');
  await sender.locator('#photo-build-drawings').click();
  await sender.waitForFunction(()=>document.querySelector('#photo-revision-count').textContent==='2 / 20');
  await take(sender,'#photo-download-workspace','sender.json');await take(sender,'#photo-download-archive','sender.zip');
  const snapshot=JSON.parse(await fs.readFile(path.join(output,'sender.json')));
  assert.deepEqual(snapshot.revisions.map(r=>[r.drawingSettings.revision,r.project.evidence[0].sha256]),[['R01',hash(a)],['R02',hash(b)]]);
  assert.deepEqual(await keys(sender),[hash(a),hash(b),hash(excluded)].sort());
  const receiver=await open();await receiver.goto(address);await ready(receiver);
  assert.match(await preview(receiver,'sender.json'),/JSON 只携带证据登记/);
  const navigation=receiver.waitForEvent('load');await receiver.locator('#photo-restore-commit').click();
  await navigation;assert.ok(new URL(receiver.url()).searchParams.has('platformProject'));await ready(receiver);await counts(receiver,'0 / 1');
  assert.deepEqual(await keys(receiver),[]);
  const receivingOwner=new URL(receiver.url()).searchParams.get('platformProject');
  const {readIntakeMembers,intakeZip}=await import(path.join(root,'core/project-intake-archive.js'));
  const members=await readIntakeMembers(await fs.readFile(path.join(output,'sender.zip')));
  const original=[...members.keys()].find(name=>name.startsWith('photos/'));
  const mixed=members.get(original).slice();mixed[mixed.length-1]^=1;members.set(original,mixed);
  const corrupt=intakeZip([...members].map(([name,content])=>({name,content})));
  await receiver.locator('#photo-restore-project').setInputFiles({name:'corrupt.zip',mimeType:'application/zip',buffer:Buffer.from(corrupt)});
  await receiver.waitForFunction(()=>document.querySelector('#photo-notice')?.textContent.includes('照片摘要'));
  assert.ok(await receiver.locator('#photo-restore-preview').isHidden());assert.deepEqual(await keys(receiver),[]);
  const description=await preview(receiver,'sender.zip');assert.match(description,/已核对 2 份不同的原图/);
  await receiver.locator('#photo-restore-cancel').click();assert.deepEqual(await keys(receiver),[]);await counts(receiver,'0 / 1');
  await preview(receiver,'sender.zip');await receiver.locator('#photo-restore-commit').click();
  await receiver.locator('#photo-restore-preview').waitFor({state:'hidden'});await counts(receiver,'1 / 1');
  assert.deepEqual(await keys(receiver),[hash(a),hash(b)].sort());
  await receiver.reload();await ready(receiver);await counts(receiver,'1 / 1');
  assert.equal((await activePhoto(receiver)).sha256,hash(b));
  await receiver.locator('.photo-revisions summary').click();
  const revisions=[];
  for(const [n,r] of snapshot.revisions.entries()){
    const label=r.drawingSettings.revision,expected=[a,b][n];
    await receiver.locator('#photo-revision-select').selectOption(r.id);await receiver.locator('#photo-restore-revision').click();
    await receiver.locator('#photo-evidence-list [title="'+hash(expected)+'"]').waitFor({state:'attached'});
    const image=await activePhoto(receiver);
    assert.equal(image.sha256,hash(expected));assert.equal(image.width,448);assert.equal(image.height,240);
    assert.equal(Number((await receiver.locator('#photo-model-height').innerText()).replaceAll(',','')),r.project.parameters.totalRise.value);
    await take(receiver,'[data-photo-export=dxf]',label+'.dxf');
    await receiver.evaluate(()=>window.print=()=>{});
    await receiver.locator('#photo-print').click();
    const sheets=await receiver.locator('#photo-print-pages section').evaluateAll(items=>items.map(item=>({sheet:item.dataset.sheetId,revision:item.dataset.revision})));
    assert.equal(sheets.length,6);assert.ok(sheets.every(sheet=>sheet.revision===label));
    await receiver.pdf({path:path.join(output,label+'.pdf'),preferCSSPageSize:true,printBackground:true});
    revisions.push({label,sourceRevision:r.id,photo:image,totalRiseMm:r.project.parameters.totalRise.value,flightWidthMm:r.project.parameters.flightWidth.value,sheets});
  }
  await take(receiver,'#photo-download-archive','received.zip');await take(receiver,'#photo-download-workspace','received.json');
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(output,'received.json'))),snapshot);
  assert.equal(hash(await fs.readFile(path.join(output,'received.zip'))),hash(await fs.readFile(path.join(output,'sender.zip'))));
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(output,'browser.json'),JSON.stringify({synthetic:true,engineeringApproved:false,browser:browser.version(),sourceProject:owner,receivingProject:receivingOwner,
    sourceCase:snapshot.project.id,sourceOriginals:3,legacyJSONOriginals:0,cancelledPreviewOriginals:0,corruptOriginalRejectedBeforeStorage:true,receivedOriginals:2,excludedSHA256:hash(excluded),reopenedAfterReload:true,
    archiveSHA256:hash(await fs.readFile(path.join(output,'sender.zip'))),identicalReexport:true,revisions,pageErrors:errors},null,2)+'\n');
  console.log('Two revisions, two original images and twelve A3 sheets received in a fresh browser.');
}finally{await browser.close();}
