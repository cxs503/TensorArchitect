import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const repo=path.resolve(process.argv[2]), out=path.resolve(process.argv[3]);
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const native=process.env.PYTHON ?? 'python', source=JSON.parse(await fs.readFile(path.join(out,'clinic-source.json')));
const root=path.join(repo,'dist');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.py':'text/plain','.wasm':'application/wasm'};
const hash=buffer=>createHash('sha256').update(buffer).digest('hex');
const receipt={checks:[], errors:[], drawings:[], sourceGUID:source.ifcGUID};
const server=http.createServer(async(req,res)=>{
  try {
    const pathname=new URL(req.url,'http://localhost').pathname, target=path.resolve(root,'.'+decodeURIComponent(pathname));
    if(!target.startsWith(root+path.sep)) throw Error('path');
    const data=await fs.readFile(target);res.writeHead(200,{'Content-Type':mime[path.extname(target)]??'application/octet-stream'}).end(data);
  } catch {res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try {
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
  receipt.browser=browser.version();
  const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const page=await context.newPage();page.setDefaultTimeout(30000);
  page.on('pageerror',err=>receipt.errors.push(err.message));
  const text=async(selector,expected)=>page.waitForFunction(([selector,s])=>document.querySelector(selector)?.textContent.includes(s),[selector,expected]);
  const choose=async(selector,sha)=>{
    const option=page.locator(selector+' option').filter({hasText:sha.slice(0,12)}), id=await option.getAttribute('value');
    await page.locator(selector).selectOption(id);return id;
  };
  const upload=async(name,buffer)=>{
    const ext=path.extname(name), selector=ext==='.dxf'?'#footprint-original':'#footprint-packet';
    await page.locator('#file-role').selectOption('other');
    await page.locator('#source-files').setInputFiles({name,mimeType:ext==='.dxf'?'application/dxf':'application/json',buffer});
    await page.locator('#file-form button[type="submit"]').click();
    await text(selector,hash(buffer).slice(0,12));
  };
  const download=async(button,file)=>{
    const pending=page.waitForEvent('download');await page.locator(button).click();
    const item=await pending;assert.equal(await item.failure(),null);await item.saveAs(path.join(out,file));
  };
  await page.goto(origin+'/project-intake.html');
  await text('#intake-notice','项目工具已就绪');
  const name='诊所 1C18 尺寸工作流复核';
  await page.locator('#new-project-name').fill(name);await page.locator('#project-create button[type="submit"]').click();
  await page.waitForURL(url=>url.searchParams.has('platformProject'));await text('#project-title',name);
  receipt.platformProject=new URL(page.url()).searchParams.get('platformProject');
  let previousReport,latest;
  for(const stage of ['A','B']){
    const raw=await fs.readFile(path.join(out,'room-'+stage+'.dxf')), originalName='1C18.dxf';
    await upload(originalName,raw);
    const id=await choose('#footprint-original',hash(raw));assert.ok(id);
    if(previousReport){
      await choose('#footprint-packet',previousReport);await page.locator('#dimension-check').click();
      await text('#intake-notice','原件或来源版本不一致');assert.ok(await page.locator('#dimension-summary').isHidden());
      receipt.checks.push('Old report rejected for the same filename after a text-only drawing edit');
    }
    await download('#dimension-export','job-'+stage+'.zip');
    const dir=path.join(out,'job-'+stage);await fs.mkdir(dir,{recursive:true});
    execFileSync(native,['-m','zipfile','-e',path.join(out,'job-'+stage+'.zip'),dir]);
    const request=JSON.parse(await fs.readFile(path.join(dir,'request.json')));
    assert.deepEqual(await fs.readFile(path.join(dir,'source.dxf')),raw);
    assert.equal(request.documentId,id);assert.equal(request.sourceSHA256,hash(raw));
    const program=await fs.readFile(path.join(dir,'dxf-linear-dimensions.py'));
    assert.equal(request.toolSHA256,hash(program));
    assert.deepEqual(program,await fs.readFile(path.join(repo,'scripts/project-acceptance/dxf-linear-dimensions.py')));
    execFileSync(native,['-I','dxf-linear-dimensions.py','source.dxf','--project-request','request.json','--output','dimensions.json'],{cwd:dir});
    const bytes=await fs.readFile(path.join(dir,'dimensions.json'));
    const packet=JSON.parse(bytes);assert.equal(packet.measurement.records.length,2);
    const width=packet.measurement.records.find(row=>row.handle===source.widthHandle);
    const depth=packet.measurement.records.find(row=>row.handle===source.depthHandle);
    assert.ok(Math.abs(width.geometricLengthMetres-source.envelopeWidthM)<1e-9);
    assert.ok(Math.abs(depth.geometricLengthMetres-source.envelopeDepthM)<1e-9);
    if(stage==='B')assert.equal(width.rawText,'9999');
    await fs.writeFile(path.join(out,'dimensions-'+stage+'.json'),bytes);
    const verifyFile=file=>execFileSync(native,['-I','dxf-linear-dimensions.py','source.dxf','--project-request','request.json','--verify-readback',file],{cwd:dir,stdio:['ignore','pipe','pipe']});
    assert.equal(JSON.parse(verifyFile(path.join(out,'dimensions-'+stage+'.json'))).readbackSHA256,hash(bytes));
    const forged=structuredClone(packet);
    forged.measurement.records[0].definitionPointsMetres=forged.measurement.records[0].definitionPointsMetres.map(([x,y,z])=>[x+10,y,z]);
    await fs.writeFile(path.join(dir,'moved.json'),JSON.stringify(forged));
    assert.throws(()=>verifyFile('moved.json'),/fresh source measurement/);
    await upload('dimensions-'+stage+'.json',bytes);await choose('#footprint-original',hash(raw));await choose('#footprint-packet',hash(bytes));
    await page.locator('#dimension-check').click();await text('#dimension-summary','2 个线性尺寸');
    if(stage==='B')await text('#dimension-summary','9999');
    assert.ok(await page.locator('#footprint-continue').isHidden());assert.equal(packet.measurement.engineeringApproved,false);
    receipt.drawings.push({stage,sourceSHA256:hash(raw),reportSHA256:hash(bytes),sourceDocumentId:id,
      widthM:width.geometricLengthMetres,depthM:depth.geometricLengthMetres,widthText:width.rawText});
    previousReport=hash(bytes);latest=packet;
  }
  receipt.checks.push('Two offline jobs executed from actual browser downloads and checked against IFC floor extents');
  await page.reload();await text('#project-title',name);await choose('#footprint-original',latest.request.sourceSHA256);await choose('#footprint-packet',previousReport);
  await page.locator('#dimension-check').click();await text('#dimension-summary','9999');
  receipt.checks.push('Same project and both second-revision dimensions restored after reloading');
  await download('#export-archive','intake.zip');
  const {readProjectIntakeArchive}=await import(pathToFileURL(path.join(repo,'dist/core/project-intake-archive.js')).href);
  const archive=await readProjectIntakeArchive(new Uint8Array(await fs.readFile(path.join(out,'intake.zip'))));
  const restored=archive.state??archive;
  const restoredHashes=new Set(restored.files.map(file=>hash(file.bytes)));
  for(const item of receipt.drawings){assert.ok(restoredHashes.has(item.sourceSHA256));assert.ok(restoredHashes.has(item.reportSHA256));}
  receipt.checks.push('Native reread rejected a forged origin with equal length; the complete intake backup restored both original and report revisions');
  const corrupt=structuredClone(latest);corrupt.measurement.records[0].geometricLengthMetres=9.999;
  const bad=Buffer.from(JSON.stringify(corrupt));await upload('length-mismatch.json',bad);
  await choose('#footprint-original',latest.request.sourceSHA256);await choose('#footprint-packet',hash(bad));
  await page.locator('#dimension-check').click();await text('#intake-notice','复算不符');assert.ok(await page.locator('#dimension-summary').isHidden());
  receipt.checks.push('Altered geometric length rejected despite matching source identifiers');
  assert.equal(restored.files.length,4);
  const external=await browser.newContext({serviceWorkers:'block'});
  await external.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const receiver=await external.newPage();
  receiver.on('pageerror',e=>receipt.errors.push(e.message));
  await receiver.goto(origin+'/project-intake.html');
  await receiver.waitForFunction(()=>document.querySelector('#intake-notice')?.textContent.includes('项目工具已就绪'));
  await receiver.locator('#archive-file').setInputFiles(path.join(out,'intake.zip'));
  await receiver.locator('#restore-commit').click();
  await receiver.waitForURL(url=>url.searchParams.has('platformProject'));
  await receiver.locator('#footprint-original option').filter({hasText:latest.request.sourceSHA256.slice(0,12)}).waitFor({state:'attached'});
  await receiver.locator('#footprint-original').selectOption(latest.request.documentId);
  const reportOption=receiver.locator('#footprint-packet option').filter({hasText:previousReport.slice(0,12)});
  await receiver.locator('#footprint-packet').selectOption(await reportOption.getAttribute('value'));
  await receiver.locator('#dimension-check').click();
  await receiver.waitForFunction(()=>document.querySelector('#dimension-summary')?.textContent.includes('9999'));
  receipt.checks.push('Independent browser restored the four original files and reopened the same dimension report');
  await external.close();
  assert.deepEqual(receipt.errors,[]);
  await fs.writeFile(path.join(out,'browser-receipt.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify(receipt));
} finally {await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
