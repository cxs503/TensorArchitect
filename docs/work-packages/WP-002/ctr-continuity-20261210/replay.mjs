// Real CTR intake, building document and decision trail. The compatibility-format
// file is assembled for this replay from the registered project originals.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const [dist, archive, modelFile, dossierFile, output] = process.argv.slice(2).map(x => path.resolve(x));
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const dossier = JSON.parse(await fs.readFile(dossierFile));
const model = JSON.parse(await fs.readFile(modelFile));
assert.equal(dossier.id, model.id);
assert.equal(dossier.sourceRevision, 54);
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml'};
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url,'http://localhost');
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  if (url.pathname.startsWith('/api/')) return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({configured:false,available:false,tasks:[],modules:[],tools:[]}));
  const file = path.resolve(dist,'.'+decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(dist+path.sep)) return res.writeHead(403).end();
  try { const data=await fs.readFile(file); res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(data); }
  catch { res.writeHead(404).end(); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'ctr-continuity-chromium-'));
const receipt={format:'ctr-browser-process-restart',projectSource:'OpeningDesign/CTR@8bd6f2a27715c863ff729457a2dc433de75b5005',archiveSHA256:hash(await fs.readFile(archive)),modelFileSHA256:hash(await fs.readFile(modelFile)),startedAt:new Date().toISOString(),navigation:[],errors:[],professionalReceipt:false};
const draftNote='复核草稿：南墙过梁尚待责任方确认实际荷载分区。';
let context,page,projectId,buildingId,phase='setup';
async function launch() {
  context=await chromium.launchPersistentContext(profile,{headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',serviceWorkers:'block',acceptDownloads:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  context.setDefaultTimeout(45000);
  await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  page=context.pages()[0]||await context.newPage();
  page.on('pageerror',e=>receipt.errors.push(e.message));
  page.on('dialog',d=>d.accept());
  receipt.chromium=context.browser().version();
}
async function navigation(area) {
  const link=page.locator('[data-project-area="'+area+'"]');
  const target=new URL(await link.getAttribute('href'),page.url());
  console.log(phase,area,target.pathname,target.hash);
  await Promise.all([page.waitForURL(u=>u.pathname===target.pathname&&u.hash===target.hash,{waitUntil:'domcontentloaded'}),link.click()]);
  await page.waitForFunction(()=>document.querySelectorAll('.project-area-nav a').length===6&&!document.querySelector('#platform-project-context')?.textContent.includes('正在读取'));
  const url=new URL(page.url());
  assert.equal(url.searchParams.get('platformProject'),projectId);
  if (url.searchParams.has('project')) assert.equal(url.searchParams.get('project'),buildingId);
  receipt.navigation.push({phase,area,path:url.pathname+url.hash,projectId,buildingDocumentId:url.searchParams.get('project')});
}
async function engineering() {
  await page.locator('.project-view-menu summary').click();
  await page.locator('.project-tools-nav a[href*="engineering.html"]').click();
  await page.waitForFunction(n=>document.querySelector('#engineering-project-summary')?.textContent.includes(n),model.name);
  const url=new URL(page.url());
  assert.equal(url.searchParams.get('platformProject'),projectId);assert.equal(url.searchParams.get('project'),buildingId);
}
async function makeLegacyInput() {
  return page.evaluate(async()=>{
    const {loadProjectModel,loadProjectIntake}=await import('/core/project/browser-context.js');
    const {createEngineeringWorkspace}=await import('/core/engineering-delivery.js');
    const [model,intake]=await Promise.all([loadProjectModel(),loadProjectIntake()]);
    const source=name=>{
      const doc=intake.dossier.documents.find(d=>d.originalName===name);
      const binary=intake.files.find(f=>f.documentId===doc.id);
      return {doc,text:new TextDecoder().decode(binary.bytes)};
    };
    const frame=source('revised-gravity-model.json'),csv=source('issued-lintel-ULS.csv');
    const row=csv.text.split(/\r?\n/).map(s=>s.split(',').map(v=>v.trim())).find(x=>x[0]==='ELU02'&&x[1]==='18'&&x[2]==='1');
    const reference=Number(row[5]);if(reference!==266214.050162)throw Error('Unexpected XC reference');
    const w=createEngineeringWorkspace({name:'CTR 南墙过梁 · 历史工作区格式重放',project:model.project,dossier:intake.dossier});
    const input=JSON.parse(frame.text);
    // The source member label refers to the south lintel, which is absent from
    // the ramp-wall BIM. Only detach this label in the independent analysis.
    for (const member of input.members) {
      if (member.objectId !== 'CTR-SOUTH-LINTEL') throw Error('Unexpected source object link');
      delete member.objectId;
    }
    const job={id:'ctr-lintel-revised',toolId:'structure.frame3d.combinations',input,objectIds:[],spaceIds:[]};
    w.design.basis.source=frame.doc.originalName+' SHA256 '+frame.doc.sha256+'；独立计算删去各杆件的南墙过梁对象标签，项目坡道墙 BIM 无对应实体。';
    w.design.jobs=[job];
    w.design.numericChecks=['gte','lte'].map((operator,i)=>({id:'ctr-ELU02-'+operator,title:'XC 梁端剪力与竖向支反力 '+operator,jobId:job.id,discipline:'structure',resultPath:['combinations','1','nodes','34','reactionForces','2'],operator,limit:reference+(i===0?-1:1),unit:'N',standard:{code:'CTR-XC-READBACK',edition:'2019-11-26',clause:'ELU02 / element 18 / section 1 / Vz',source:csv.doc.originalName+' SHA256 '+csv.doc.sha256+'；软件对读容差 ±1 N。'}}));
    return JSON.stringify(w,null,2)+'\n';
  });
}
async function capture() {
  return page.evaluate(async id=>{
    const {openPlatformProjectLibrary}=await import('/core/platform-project.js');
    const {loadProjectIntake,loadProjectModel}=await import('/core/project/browser-context.js');
    const lib=await openPlatformProjectLibrary();
    try {
      const [intake,bim,p,e,ph,eh]=await Promise.all([loadProjectIntake(id),loadProjectModel(id),lib.getWorkspace(id,'production'),lib.getWorkspace(id,'engineering'),lib.workspaceRevisions(id,'production'),lib.workspaceRevisions(id,'engineering')]);
      const history=rows=>rows.map(r=>({revision:r.revision,hash:r.contentHash??r.sha256})).sort((a,b)=>a.revision-b.revision);
      const im=p.payload.workspace.engineeringImports[0];
      const content=JSON.parse(im.sourceText);
      const hashes=async t=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(t)))).map(a=>a.toString(16).padStart(2,'0')).join('');
      return {intakeStateHash:await hashes(JSON.stringify({calculations:intake.calculations,exchange:intake.exchange,cad:intake.cad})),savedCalculations:intake.calculations?.length??0,dossier:intake.dossier,allPresent:intake.files.length===intake.dossier.documents.length,building:bim.project,engineering:history(eh),production:history(ph),workspaces:{engineering:e.revision,production:p.revision},tasks:p.payload.workspace.tasks.map(t=>t.id),imports:p.payload.workspace.engineeringImports.length,importHash:im.sourceSHA256,sourceTextHash:await hashes(im.sourceText),importReport:im.report,numeric:content.payload.workspace.design.numericChecks,sourceDraft:content.payload.draft.basisSource,localDraft:e.payload.draft.basisSource,sourceDossier:content.payload.workspace.dossier,originalHash:await hashes(content.payload.originalImport.text),originalEngineeringHash:await hashes(e.payload.originalImport.text),aliases:(await lib.get(id)).aliases};
    } finally {lib.close();}
  },projectId);
}
async function runProduction() {
  await page.locator('#production-run').click();
  const button=page.locator('[data-download-task-result]');
  await button.waitFor({state:'attached'}); assert.equal(await button.count(),1);
  const details=button.locator('xpath=ancestor::details[1]');
  if (await details.count() && !await details.evaluate(el=>el.open)) await details.locator('summary').first().click();
  const [download]=await Promise.all([page.waitForEvent('download'),button.click()]);
  const data=JSON.parse(await fs.readFile(await download.path()));
  const c=data.result.results.combinations.find(x=>x.selection.id==='ELU02');
  assert.equal(c.nodes.at(-1).id,'N34');
  const reaction=c.nodes.at(-1).reactionForces[2];
  assert.ok(Math.abs(reaction-266214.050162)<1);
  return {inputSHA256:data.inputSHA256,resultSHA256:data.resultSHA256,reactionN:reaction,xcReferenceN:266214.050162,residualN:reaction-266214.050162};
}
try {
  await launch();
  await page.goto(origin+'/project-intake.html');
  await page.waitForFunction(()=>document.querySelector('#intake-notice')?.textContent.includes('项目工具已就绪'));
  await page.locator('#archive-file').setInputFiles(archive);
  await page.locator('#restore-commit:enabled').click();
  await page.waitForFunction(n=>document.querySelectorAll('#document-list [data-download-source]').length===n,dossier.documents.length);
  await page.waitForFunction(()=>document.querySelector('#restore-preview').hidden && document.querySelector('#intake-notice').textContent.includes('恢复'));
  await page.waitForFunction(()=>new URL(location.href).searchParams.has('platformProject'));
  projectId=new URL(page.url()).searchParams.get('platformProject');
  await navigation('model');
  await page.locator('#project-model-file').setInputFiles(modelFile);
  await page.waitForFunction(n=>document.querySelector('#project-name')?.value===n,model.name);
  buildingId=new URL(page.url()).searchParams.get('project');
  assert.ok(buildingId);
  await navigation('tasks'); await engineering();
  const source=await makeLegacyInput();
  receipt.compatibilityFileSHA256=hash(source);
  await page.locator('#engineering-file').setInputFiles({name:'ctr-legacy.json',mimeType:'application/json',buffer:Buffer.from(source)});
  await page.waitForFunction(()=>document.querySelector('#engineering-notice')?.textContent.includes('ctr-legacy.json'));
  await page.locator('#engineering-run').click();
  await page.waitForFunction(()=>document.querySelector('#engineering-report')?.getAttribute('srcdoc'));
  assert.equal(await page.locator('.issue-row').filter({hasText:'266214.042'}).count(),2);
  const reportHTML=await page.locator('#engineering-report').getAttribute('srcdoc');
  assert.ok(reportHTML.includes('ctr-ELU02-gte')||reportHTML.includes('XC 梁端剪力与竖向支反力 gte'));
  await page.locator('#engineering-save').click();
  await page.waitForFunction(()=>document.querySelector('#engineering-save-status')?.textContent.includes('修订'));
  const basisEditor=page.locator('#engineering-basis-source');
  await basisEditor.fill((await basisEditor.inputValue())+'\n'+draftNote);

  await navigation('tasks');
  await page.locator('#production-migrate-project-engineering').click();
  await page.locator('#production-migration:not([hidden])').waitFor();
  assert.match(await page.locator('#production-migration-summary').textContent(),/2 项旧数值检查/);
  await page.locator('#production-migration-apply').click();
  await page.locator('#production-save').click();
  await page.waitForFunction(()=>document.querySelector('#production-save-state')?.textContent.includes('已保存到项目'));
  receipt.beforeCalculation=await runProduction();
  await navigation('review'); await navigation('delivery');
  const before=await capture();
  assert.deepEqual(before.dossier,dossier); assert.deepEqual(before.sourceDossier,dossier);
  assert.deepEqual(before.building.bim.authoring,model.bim.authoring);assert.equal(before.building.revision,model.revision);
  assert.equal(before.allPresent,true); assert.equal(before.savedCalculations,2); assert.equal(before.imports,1); assert.equal(before.tasks.length,1);
  assert.equal(before.originalHash,hash(source));assert.equal(before.originalEngineeringHash,hash(source));
  assert.equal(before.sourceTextHash,before.importHash);assert.equal(before.numeric.length,2); assert.ok(before.engineering.length>=2);
  assert.ok(before.sourceDraft.endsWith(draftNote)); assert.equal(before.sourceDraft,before.localDraft);
  assert.equal(before.importReport.numericChecksStatus,'retained-not-executed');
  assert.equal(before.importReport.currentResultsImported,false);
  assert.ok([...before.production,...before.engineering].every(x=>x.hash));
  await context.close();context=null;
  phase='after-process-restart';await launch();
  const entry=new URL('/bim.html',origin);entry.searchParams.set('platformProject',projectId);
  await page.goto(entry.href);
  await page.waitForFunction(n=>document.querySelector('#project-name')?.value===n,model.name);
  for(const area of ['sources','overview','model','tasks','review','delivery']) await navigation(area);
  const after=await capture(); assert.deepEqual(after,before);
  await navigation('tasks');
  assert.equal(await page.locator('#production-report').isDisabled(),true);
  receipt.afterCalculation=await runProduction();assert.deepEqual(receipt.afterCalculation,receipt.beforeCalculation);
  await engineering();
  assert.equal(await page.locator('#engineering-basis-source').inputValue(),after.localDraft);
  const checks=JSON.parse(await page.locator('#engineering-checks-json').inputValue());assert.deepEqual(checks,before.numeric);
  await page.locator('#engineering-run').click();
  await page.waitForFunction(()=>document.querySelector('#engineering-report')?.getAttribute('srcdoc'));
  assert.equal(await page.locator('.issue-row').filter({hasText:'266214.042'}).count(),2);
  assert.deepEqual(receipt.errors,[]);
  Object.assign(receipt,{projectId,buildingId,dossierId:dossier.id,sourceRevision:dossier.sourceRevision,dossierRevision:dossier.revision,modelRevision:model.revision,restoredCalculations:after.savedCalculations,intakeStateHash:after.intakeStateHash,verifiedOriginals:dossier.documents.map(d=>({name:d.originalName,sha256:d.sha256,bytes:d.bytes})),reviews:dossier.reviews.length,engineeringHistory:after.engineering,productionHistory:after.production,preservedUnappliedDraft:draftNote,migrationSHA256:after.importHash,oldChecks:after.numeric,oldCheckMigrationStatus:after.importReport.numericChecksStatus,tasks:after.tasks,passed:true,finishedAt:new Date().toISOString()});
  await fs.writeFile(output,JSON.stringify(receipt,null,2)+'\n');console.log('PASS',projectId,receipt.afterCalculation);
} catch (e) {
  console.error(phase,page?.url(),await page?.locator('#platform-project-error,#intake-notice,#engineering-error,#production-error,#engineering-notice,#production-notice,#intake-error').allTextContents().catch(()=>[]));
  throw e;
} finally {
  await context?.close(); server.closeAllConnections();await new Promise(r=>server.close(r));
  await fs.rm(profile,{recursive:true,force:true});
}
