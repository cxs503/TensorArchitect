/** Local browser acceptance for photo reconstruction.
 * Usage: node tests/manual/photo-reconstruction-browser.mjs REPOSITORY_ROOT OUTPUT_DIRECTORY PHOTO_DIRECTORY
 * PLAYWRIGHT_MODULE and CHROMIUM_MODULE may point to installed modules.
 * Uses actual local source and supplied photos. The status endpoint is an explicit
 * unconfigured local fixture; this is NOT a production or vision-provider test.
 */
import fs from 'node:fs';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
if(!process.argv[2]||!process.argv[3]||!process.argv[4]) throw new Error('Provide repository root, output directory and the case photo directory.');
const root=path.resolve(process.argv[2]);
const out=path.resolve(process.argv[3]);
const uploads=path.resolve(process.argv[4]);
fs.mkdirSync(out,{recursive:true});
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const {default:binary}=await import(process.env.CHROMIUM_MODULE||'@sparticuz/chromium');
const runtimeFiles=['dist/core/photo-reconstruction.js','dist/photo-reconstruction-ui.js','dist/photo-reconstruction-viewer.js','dist/photo-reconstruction.html','dist/photo-reconstruction.css'];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const sourceHashes=()=>Object.fromEntries(runtimeFiles.map(file=>[file,sha(fs.readFileSync(path.join(root,file)))]));
const report={startedAt:new Date().toISOString(),scope:'Actual local Chromium, static runtime, real uploaded photos; no production or live vision execution',statusEndpoint:'explicit-unconfigured-fixture',sourceHashes:sourceHashes(),checks:[],pageErrors:[],visualInspection:'pending'};
let postRequests=0;
const server=createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname;if(req.method==='POST')postRequests++;if(pathname==='/api/photo-reconstruction/status'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({configured:false}));return;}const file=path.resolve(root,'dist','.'+pathname);if(!file.startsWith(path.join(root,'dist')+path.sep)){res.statusCode=403;res.end();return;}try{res.setHeader('Content-Type',({'.js':'application/javascript','.css':'text/css','.html':'text/html'})[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file));}catch{res.statusCode=404;res.end('Not found');}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:await binary.executablePath(),args:binary.args});
report.browserVersion=browser.version();const context=await browser.newContext({viewport:{width:1480,height:1050},acceptDownloads:true});const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>report.pageErrors.push(e.message));page.on('dialog',d=>d.accept());
const pass=(name,details={})=>{report.checks.push({name,status:'passed',...details});};
try{
 await page.goto(`http://127.0.0.1:${server.address().port}/photo-reconstruction.html`);await page.waitForSelector('canvas[data-render-state=rendered]');
 report.initialModel=await page.evaluate(async()=>{const c=await import('./core/photo-reconstruction.js'),p=c.createPhotoStairProject(),m=c.buildPhotoStairModel(p);return {objects:m.objects.length,triangles:m.metrics.triangles,geometryFingerprint:p.review.geometryFingerprint,flightIds:m.objects.filter(o=>o.kind==='flight').map(o=>o.id),parameters:p.parameters,renderedObjects:Number(document.getElementById('photo-model-canvas').dataset.objects),renderedFaces:Number(document.getElementById('photo-model-canvas').dataset.faces)};});
 assert.equal(report.initialModel.objects,258);assert.equal(report.initialModel.triangles,3352);assert.equal(await page.locator('#photo-model-objects').textContent(),'258');assert.equal(await page.locator('#photo-evidence-list article').count(),8);assert.deepEqual(report.initialModel.flightIds,['flight-1','flight-2']);assert.equal(report.initialModel.renderedObjects,257);pass('Final 258-object model; both flight objects and 8 evidence entries; wall explicitly hidden',report.initialModel);
 await page.screenshot({path:out+'/desktop-initial.png',fullPage:true});await page.locator('#photo-model-canvas').screenshot({path:out+'/desktop-model.png'});
 await page.locator('[data-photo-tab=parameters]').click();await page.locator('[data-parameter-key=totalRise] input[data-field=value]').fill('4480');await page.locator('#photo-parameters-form button[type=submit]').click();assert.equal(await page.locator('#photo-model-height').textContent(),'4,480');pass('Parameter change updates actual model',{from:4200,to:4480});
 await page.locator('[data-photo-view=section]').click();assert.ok((await page.locator('#photo-drawing-stage').innerHTML()).includes('4480'));pass('Same-source section carries changed height');
 const downloadP=page.waitForEvent('download');await page.locator('[data-photo-export=dxf]').click();const dxf=await downloadP;await dxf.saveAs(out+'/browser-output.dxf');assert.ok(fs.readFileSync(out+'/browser-output.dxf','utf8').includes('4480'));pass('Actual browser DXF download includes revised value',{sha256:sha(fs.readFileSync(out+'/browser-output.dxf'))});
 await page.locator('[data-photo-tab=evidence]').click();await page.locator('#photo-files').setInputFiles([path.join(uploads,'mmexport1796693529851.jpg'),path.join(uploads,'mmexport1796693538669.jpg')]);await page.waitForFunction(()=>document.getElementById('photo-evidence-count').textContent.startsWith('2 /'));assert.equal(await page.locator('.photo-evidence-card img').count(),2);pass('Two supplied photos linked, hashed and stored locally');
 await page.reload();await page.waitForFunction(()=>document.getElementById('photo-evidence-count').textContent.startsWith('2 /'));assert.equal(await page.locator('#photo-model-height').textContent(),'4,480');pass('Reload restores parameters and actual photo blobs');
 const pendingJSON=page.waitForEvent('download');await page.locator('#photo-save-project').click();const json=await pendingJSON;await json.saveAs(out+'/browser-project.json');const project=JSON.parse(fs.readFileSync(out+'/browser-project.json'));assert.equal(project.evidence.filter(e=>e.sha256).length,2);assert.equal(project.review.constructionReady,false);report.revisedGeometryFingerprint=project.review.geometryFingerprint;pass('Project download carries source hashes and draft state',{geometryFingerprint:project.review.geometryFingerprint});
 await page.locator('#photo-restore-project').setInputFiles(out+'/browser-project.json');await page.locator('#photo-restore-commit').click();await page.waitForFunction(()=>document.getElementById('photo-notice').textContent.startsWith('项目已恢复'));pass('Explicit project restore');
 await page.screenshot({path:out+'/desktop-photo-evidence.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:out+'/mobile.png',fullPage:true});const dimensions=await page.evaluate(()=>({scrollWidth:document.documentElement.scrollWidth,viewportWidth:innerWidth}));assert.ok(dimensions.scrollWidth<=dimensions.viewportWidth);pass('390px mobile view has no page overflow',dimensions);
 assert.equal(postRequests,0);pass('No photo upload POST without explicit recognition click',{postRequests});assert.deepEqual(report.pageErrors,[]);assert.deepEqual(sourceHashes(),report.sourceHashes);pass('Runtime source unchanged throughout acceptance');report.status='passed';
}catch(error){report.status='failed';report.failure=error.stack;throw error;}finally{report.finishedAt=new Date().toISOString();fs.writeFileSync(out+'/checks.json',JSON.stringify(report,null,2));await browser.close();await new Promise(r=>server.close(r));console.log(JSON.stringify({status:report.status,checks:report.checks.length,pageErrors:report.pageErrors,objects:report.initialModel?.objects,geometryFingerprint:report.initialModel?.geometryFingerprint,report:out+'/checks.json'}));}
