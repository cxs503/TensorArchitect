/** Re-import and download the same real clinic in three explicit federation modes on loopback. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {pathToFileURL} from 'node:url';
const [repo,folder,ifc]=process.argv.slice(2);
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE));
const source=JSON.parse(await fs.readFile(path.join(folder,'source.json')));
const stages=JSON.parse(await fs.readFile(path.join(folder,'model-receipt.json')));
const root=path.resolve(repo,'dist');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json'};
const server=http.createServer(async(req,res)=>{
  try{
    const file=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
    if(!file.startsWith(root+path.sep))throw Error();
    res.writeHead(200,{'Content-Type':mime[path.extname(file)]??'application/octet-stream'}).end(await fs.readFile(file));
  }catch{res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
  const origin='http://127.0.0.1:'+server.address().port;
  const receipt={browser:browser.version(),modes:[]};
  for(const mode of ['index','selected','full']){
    const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(150000);
    await page.goto(origin+'/bim.html',{waitUntil:'domcontentloaded'});
    await page.locator('[data-select-object]').first().waitFor();
    await page.locator('#file-input').setInputFiles(path.join(folder,'survey','model.json'));
    await page.waitForFunction(()=>document.querySelector('#project-name').value.startsWith('Medical-Dental Clinic'));
    await page.locator('[data-page="federation"]').click();
    if(mode==='index')await page.locator('#reference-index-only').check();
    if(mode==='selected')await page.locator('#reference-geometry-guids').fill(source.rooms.map(r=>r.guid).join(' '));
    const start=performance.now();
    await page.locator('#reference-file').setInputFiles(ifc);
    await page.waitForFunction(()=>document.querySelector('#reference-progress').textContent.includes('已导入')||!document.querySelector('#error-banner').hidden);
    const status=await page.locator('#reference-progress').innerText();
    assert.ok(status.includes('已导入'),await page.locator('#error-banner').textContent());
    const importMs=Math.round(performance.now()-start);
    for(const [i,k] of ['x','y','z'].entries())await page.locator('#reference-placement [name="'+k+'"]').fill(String(stages.sourceToNativeTranslation[i]));
    await page.locator('#reference-placement [type="submit"]').click();
    const search=page.locator('#page-federation [name="search"]');
    for(const r of source.rooms){
      await search.fill(r.guid);
      assert.ok((await page.locator('#reference-elements').innerText()).includes(r.guid));
    }
    const usage=await page.locator('#reference-models').innerText();
    assert.ok(usage.includes('400,000'));
    const viewStart=performance.now();
    await page.locator('#reference-model-view').click();
    await page.locator('#bim-canvas').waitFor({state:'visible'});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const viewMs=Math.round(performance.now()-viewStart);
    const caption=await page.locator('#view-caption').textContent();
    await page.waitForFunction(()=>document.querySelector('#save-status').textContent.includes('已保存'));
    const wait=page.waitForEvent('download');await page.locator('#save-project').click();const download=await wait;
    const filename=path.join(folder,mode+'.json');await download.saveAs(filename);assert.equal(await download.failure(),null);
    const data=JSON.parse(await fs.readFile(filename));
    assert.equal(data.id,stages.projectId);assert.equal(data.designProfile.typeId,stages.typeId);
    assert.equal(data.bim.authoring.rooms.length,7);
    const m=data.bim.federation.models[0];assert.deepEqual(m.transform.translation,stages.sourceToNativeTranslation);
    assert.equal(m.sourceSHA256,source.sources['Clinic_Architectural.ifc']);assert.equal(m.elements.length,source.products);
    const meshes=m.elements.filter(e=>e.mesh),triangles=meshes.reduce((s,e)=>s+e.mesh.indices.length/3,0),vertices=meshes.reduce((s,e)=>s+e.mesh.positions.length/3,0);
    assert.equal(meshes.length,{index:0,selected:7,full:3258}[mode]);
    if(mode==='full')assert.equal(triangles,230369);
    if(mode==='selected')assert.deepEqual(meshes.map(e=>e.guid).sort(),source.rooms.map(r=>r.guid).sort());
    const docId=new URL(page.url()).searchParams.get('project');
    await page.reload({waitUntil:'domcontentloaded'});await page.locator('[data-page="federation"]').click();
    await search.fill(source.rooms[0].guid);
    await page.waitForFunction(g=>document.querySelector('#reference-elements').textContent.includes(g),source.rooms[0].guid);
    assert.equal(new URL(page.url()).searchParams.get('project'),docId);assert.deepEqual(errors,[]);
    await context.close();
    const receiver=await browser.newContext({serviceWorkers:'block',acceptDownloads:true});
    await receiver.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const reopened=await receiver.newPage();
    reopened.setDefaultTimeout(150000);
    reopened.on('pageerror',e=>errors.push(e.message));
    await reopened.goto(origin+'/bim.html',{waitUntil:'domcontentloaded'});
    await reopened.locator('[data-select-object]').first().waitFor();
    await reopened.locator('#file-input').setInputFiles(filename);
    await reopened.waitForFunction(()=>document.querySelector('#project-name').value.startsWith('Medical-Dental Clinic'));
    await reopened.locator('[data-page="federation"]').click();
    await reopened.locator('#page-federation [name="search"]').fill(source.rooms[0].guid);
    await reopened.waitForFunction(g=>document.querySelector('#reference-elements').textContent.includes(g),source.rooms[0].guid);
    assert.equal(await reopened.locator('#reference-models').innerText(),usage);
    const exportAgain=reopened.waitForEvent('download');await reopened.locator('#save-project').click();
    const recovered=JSON.parse(await fs.readFile(await (await exportAgain).path(),'utf8'));
    assert.deepEqual(recovered,data);
    assert.deepEqual(errors,[]);
    await receiver.close();
    receipt.modes.push({mode,freshFileRoundTrip:true,importMs,viewMs,caption,usage,status,documentId:docId,restored:true,revision:data.revision,products:m.elements.length,meshes:meshes.length,triangles,vertices,downloadBytes:(await fs.stat(filename)).size,errors});
    await fs.writeFile(path.join(folder,'browser-receipt.json'),JSON.stringify(receipt,null,2));console.log(mode,importMs,meshes.length,triangles);
  }
}finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
