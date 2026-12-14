import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
const [repo,first,out]=process.argv.slice(2),root=path.join(repo,'dist');
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const {exportBIMBCF,readBCFArchive,createBCFArchive}=await import(pathToFileURL(path.join(root,'core/bim-exchange.js')).href);
const {readProjectIntakeArchive}=await import(pathToFileURL(path.join(root,'core/project-intake-archive.js')).href);
const read=async d=>JSON.parse(await fs.readFile(d,'utf8')), save=(name,data)=>fs.writeFile(path.join(out,name),data);
const delta=await read(path.join(out,'model-delta.json')), prior=await read(path.join(first,'component-review.json'));
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json'};
const server=http.createServer(async(req,res)=>{try{
  const dest=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));if(!dest.startsWith(root+path.sep))throw Error();
  const data=await fs.readFile(dest);res.writeHead(200,{'Content-Type':mime[path.extname(dest)]??'application/octet-stream'}).end(data);
}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
  const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
  await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const page=await context.newPage();page.setDefaultTimeout(90000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const found=(sel,s)=>page.waitForFunction(([target,text])=>document.querySelector(target)?.textContent.includes(text),[sel,s]);
  const download=async(sel,name)=>{const pending=page.waitForEvent('download');await page.locator(sel).click();const file=await pending;assert.equal(await file.failure(),null);await file.saveAs(path.join(out,name));};
  const receipt={browser:browser.version(),checks:[],errors};
  await page.goto(origin+'/project-intake.html');await found('#intake-notice','项目工具已就绪');
  await page.locator('#archive-file').setInputFiles(path.join(first,'project-intake.zip'));await page.locator('#restore-commit').click();
  await found('#document-list','Clinic_Electrical.ifc');
  const projectId=new URL(page.url()).searchParams.get('platformProject');assert.ok(projectId);receipt.platformProject=projectId;
  await page.locator('#file-role').selectOption('other');await page.locator('#file-source').fill('软件测试派生电气 IFC：一项分类变更');
  await page.locator('#source-files').setInputFiles(path.join(out,'Clinic_Electrical-QA-B.ifc'));
  await page.locator('#file-form button[type="submit"]').click();await found('#document-list','Clinic_Electrical-QA-B.ifc');
  await download('#export-archive','revised-intake.zip');
  const archived=await readProjectIntakeArchive(new Uint8Array(await fs.readFile(path.join(out,'revised-intake.zip'))));
  const meta=archived.dossier;assert.equal(meta.id,prior.projectId);assert.equal(archived.files.length,8);
  receipt.dossier=meta.id;receipt.sourceRevision=meta.sourceRevision;receipt.originalRevision=prior.sourceRevision;
  assert.ok(meta.sourceRevision>prior.sourceRevision);
  const docKeys=prior.sources.filter(s=>s.originalName.endsWith('.ifc')).map(s=>s.sha256===delta.originalSHA256?'Clinic_Electrical-QA-B.ifc':s.documentId);
  const run=execFileSync(process.env.PYTHON,['-I',path.join(repo,'scripts/project-acceptance/cobie-component-readback.py'),path.join(out,'revised-intake.zip'),
    '--design',prior.stages.design.documentId,'--handover',prior.stages.handover.documentId,...docKeys.flatMap(key=>['--ifc',key]),'--output',path.join(out,'review-B.json')],{encoding:'utf8'});
  const review=await read(path.join(out,'review-B.json'));
  assert.equal(prior.projectId,review.projectId);assert.equal(review.sourceRevision,meta.sourceRevision);
  for(const stage of ['design','handover']){
    const before=prior.stages[stage],after=review.stages[stage];assert.equal(after.counts['unique-class-match'],2829);
    assert.equal(after.counts['class-conflict'],24);assert.equal(after.rows.length,before.rows.length);
    for(const [i,row] of after.rows.entries()){
      assert.equal(row.identifier,before.rows[i].identifier);assert.equal(row.row,before.rows[i].row);
      if(row.identifier!==delta.guid)assert.equal(row.status,before.rows[i].status);
      else{assert.equal(before.rows[i].status,'class-conflict');assert.equal(row.status,'unique-class-match');}
    }
  }
  receipt.checks.push('Original and QA revision retained in one intake and both stage tables recomputed');
  console.log(run.trim());
  await page.goto(origin+'/bim.html?platformProject='+encodeURIComponent(projectId));
  await page.locator('#project-model-file').setInputFiles(path.join(first,'electrical-project.json'));
  await page.locator('[data-page="federation"]').click();await found('#reference-models','Clinic_Electrical');
  // This isolated copy precedes issue import; the original delivered document stays in the QA inputs.
  await page.locator('[data-reference-action="remove"]').click();
  await page.waitForFunction(()=>!document.querySelector('[data-reference-action="remove"]'));
  await page.locator('#reference-geometry-guids').fill(await fs.readFile(path.join(first,'selection.txt'),'utf8'));
  await page.locator('#reference-file').setInputFiles(path.join(out,'Clinic_Electrical-QA-B.ifc'));
  await found('#reference-progress','已导入');await found('#save-status','已保存');
  const topicId='CLINIC-ELECTRICAL-CLASS';
  const resultText=()=>page.locator('#import-report').innerText();
  let receiptNumber=0;
  async function receiveBCF(dir,name,expected){
    await page.locator('[data-page="delivery"]').click();
    await page.locator('#file-input').setInputFiles(path.join(dir,name));
    await found('#import-report',name+' · 导入完成');
    if(expected)await found('#import-report',expected);
    await download('#download-bcf-receipt','receipt-'+(++receiptNumber)+'-'+name+'.json');
    return resultText();
  }
  const take=async name=>{await download('#save-project',name);const project=await read(path.join(out,name));return {project,issue:project.bim.issues.find(i=>i.id===topicId)};};
  await receiveBCF(first,'electrical-class.bcfzip');
  await page.locator('[data-page="coordination"]').click();
  const form=page.locator('[data-comment-issue="'+topicId+'"]');
  await form.locator('input[name="text"]').fill('软件复核留样：已收到 25 个原始设备引用，等待本版比对。');await form.locator('button[type="submit"]').click();
  await found('#issue-list','软件复核留样');await found('#save-status','已保存');
  const local=await take('local-note.json');
  const [ref]=local.project.bim.federation.models;assert.equal(ref.sourceSHA256,delta.revisedSHA256);
  const changed=ref.elements.find(e=>e.guid===delta.guid);assert.equal(changed.expressId,delta.newExpressId);assert.equal(changed.ifcClass,'IFCFLOWTERMINAL');
  const selected=new Set(review.stages.handover.rows.filter(r=>r.status==='class-conflict').map(r=>r.identifier));
  const ids=ref.elements.filter(e=>selected.has(e.guid)).map(e=>'IFCREF:'+ref.id+':'+e.expressId);
  assert.equal(ids.length,24);assert.equal(local.issue.elementIds.length,25);
  const stamp=new Date(Date.parse(local.issue.modifiedAt)+60000).toISOString();
  const note={id:'EXCHANGE-QA',author:'模拟电气复核',text:'测试修订仅调整一个设备的类别，另有 24 个待人工核实。',createdAt:stamp};
  const changedIssue={...local.issue,title:'电气分类复核：24 个设备待确认',description:'软件测试修订。资料版本 '+review.sourceRevision+'；原电气模型 '+delta.originalSHA256+'；本版 '+delta.revisedSHA256+'。',status:'in-progress',modifiedAt:stamp,elementIds:ids,comments:[note]};
  const files=await readBCFArchive(exportBIMBCF(local.project,{issues:[changedIssue],author:note.author}));
  const markup=[...files.keys()].find(n=>n.endsWith('markup.bcf'));
  files.set(markup,new TextDecoder().decode(files.get(markup)).replace(/<Labels>TensorArchitectId:[^<]+<\/Labels>/,''));
  const pack=()=>createBCFArchive([...files].map(([name,content])=>({name,content})));
  await save('review-B.bcfzip',pack());
  await receiveBCF(out,'review-B.bcfzip');
  const current=await take('before-retry.json');assert.equal(current.issue.comments.length,2);assert.equal(current.issue.elementIds.length,24);
  const newerRevision=current.project.revision;
  await receiveBCF(first,'electrical-class.bcfzip','较早的议题版本');
  const stale=await take('after-stale.json');assert.deepEqual(stale.issue,current.issue);assert.equal(stale.project.revision,newerRevision);
  await receiveBCF(out,'review-B.bcfzip');
  const retry=await take('after-retry.json');assert.deepEqual(retry.issue,current.issue);assert.equal(retry.project.revision,newerRevision);
  const old=await read(path.join(first,'electrical-received.json')),a=old.bim.issues.find(i=>i.id===topicId);
  await save('earlier-peer.bcfzip',exportBIMBCF(old,{issues:[{...a,comments:[{id:'EARLIER-PEER',author:'模拟资料员',text:'早期分支记录：保留原始电气文件供追溯。',createdAt:a.modifiedAt}]}]}));
  await receiveBCF(out,'earlier-peer.bcfzip','较早的议题版本');
  const conflict={...changedIssue,status:'accepted',comments:[{...note,text:'此文本用于检验同一评论 UUID 的冲突。'}]};
  await save('same-time-conflict.bcfzip',exportBIMBCF(local.project,{issues:[conflict]}));
  await receiveBCF(out,'same-time-conflict.bcfzip','同一评论 GUID');await found('#import-report','修改时间相同');
  const detail=await resultText();await save('conflict-report.txt',detail);
  await page.reload();await page.locator('[data-page="coordination"]').click();await found('#issue-list','24 个设备待确认');
  const final=await take('revised-received.json');
  assert.equal(final.issue.status,'in-progress');assert.equal(final.issue.comments.length,3);
  assert.deepEqual(final.issue.elementIds,current.issue.elementIds);assert.ok(final.issue.comments.some(c=>c.text===note.text));
  assert.equal(final.project.revision,newerRevision+1);assert.equal(new URL(page.url()).searchParams.get('platformProject'),projectId);
  await page.locator('[data-page="delivery"]').click();await download('#export-bcf','received.bcfzip');
  receipt.checks.push('25 historical source GUIDs resolved to the selected revised reference','24 revised references and two independent comments after unlabeled third-party-style BCF','Stale and repeat arrivals made zero changes to the saved revision','Earlier peer comment retained once; same-time topic and comment conflict left local record intact','Saved final document and re-exported BCF after a page reload');
  receipt.objectCount=final.issue.elementIds.length;receipt.commentCount=final.issue.comments.length;receipt.status=final.issue.status;
  receipt.revisionBeforeRetry=newerRevision;receipt.finalRevision=final.project.revision;assert.deepEqual(errors,[]);
  await save('browser.json',JSON.stringify(receipt,null,2)+'\n');console.log(receipt);
}finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
