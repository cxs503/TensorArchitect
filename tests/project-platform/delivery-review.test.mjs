import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {openPlatformProjectLibrary} from '../../dist/core/platform-project.js';
import {createDesignArchive} from '../../dist/core/bim-exchange.js';
import {captureProductionBaseline} from '../../dist/core/project-delivery/production-baseline.js';
import {createDesignProduction, createProductionTask, createProductionDelivery,
  normalizeDesignProduction, runDesignProduction} from '../../dist/core/design-production.js';
import {reviewProductionDelivery, compareDeliveryReviews} from '../../dist/core/project/delivery-review.js';
import {sha256} from '../../dist/core/production-data.js';

const createdAt = '2026-12-01T08:00:00.000Z';
const task = (toolId,taskId,example = true) => createProductionTask(toolId,{taskId,example});
const pump = id => task('plumbing.pump-input-power',id);

async function fixture(t) {
  const platform = await openPlatformProjectLibrary({indexedDB:new IDBFactory()});
  t.after(() => platform.close());
  const project = await platform.create({name:'合成办公项目'});
  const w = createDesignProduction({name:'阶段设计'});
  let expectedRevision = 0;
  async function issue() {
    const workspace = normalizeDesignProduction(w);
    const payload = {format:'tensorarchitect-production-session',schemaVersion:1,synthetic:true,workspace,editTexts:{}};
    const productionRecord = await platform.saveWorkspace(project.id,'production',payload,{expectedRevision});
    expectedRevision = productionRecord.revision;
    const projectBaseline = await captureProductionBaseline({
      workspace,platformProject:await platform.get(project.id),productionRecord,
    });
    return createProductionDelivery(workspace,{createdAt,projectBaseline});
  }
  return {project,w,issue};
}

test('project review counts real outputs and separates blocked, stale, provisional and out-of-scope work',async t => {
  const {project,w,issue} = await fixture(t);
  w.requiredDisciplines = ['site','structure','plumbing','architecture'];
  w.tasks = [task('site.grading','site'),task('structure.external.prepare','frame'),
    task('plumbing.pump-input-power','pump',false),{...pump('off'),enabled:false}];
  const packet = await issue();
  const r = await reviewProductionDelivery(packet.bytes,{expectedSHA256:packet.zipSHA256,expectedProjectId:project.id});
  assert.equal(r.verification,'matched-issued-archive');
  assert.equal(r.projectName,project.name);
  assert.equal(r.modelIncluded,false);
  assert.equal(r.fileCount,packet.files.length);
  assert.equal(r.drawingCount,packet.sheets.length);
  assert.equal(r.calculationBookCount,1);
  assert.equal(r.tasks.find(t => t.id === 'site').calculationBookResultBinding,'matched-result-digest');
  assert.equal(r.disciplines.length,10);
  const byId = Object.fromEntries(r.disciplines.map(d => [d.id,d]));
  assert.equal(byId.site.generatedCount,1);
  assert.equal(byId.site.provisionalCount,1);
  assert.equal(byId.site.drawingCount,packet.sheets.length);
  assert.equal(byId.site.missing.length,0);
  assert.ok(byId.site.remainingScope.length);
  assert.equal(byId.plumbing.blockedCount,1);
  assert.equal(byId.plumbing.disabledCount,1);
  assert.equal(byId.plumbing.generatedCount,0);
  assert.equal(byId.structure.staleCount,1);
  assert.match(byId.structure.nextAction,/重新绑定/);
  assert.equal(byId.architecture.taskCount,0);
  assert.ok(byId.architecture.missing.length);
  assert.equal(byId.fire.required,false);
  assert.deepEqual(byId.fire.missing,[]);
  for (const flag of ['engineeringApproved','professionalSignoff','readyForConstruction','independentAcceptance']) {
    assert.equal(r[flag],false);
  }
  assert.throws(() => {r.tasks[0].status = 'approved';},TypeError);
});

test('specialist frame and energy books retain their calculation details and bind the actual task digests',async t => {
  const {w,issue} = await fixture(t);
  w.tasks = [task('structure.frame3d.combinations','frame'),task('energy.operational.calculate','energy'),
    task('energy.operational.compare','comparison')];
  const packet = await issue();
  const r = await reviewProductionDelivery(packet.bytes);
  assert.equal(r.verification,'package-internally-consistent');
  assert.equal(r.calculationBookCount,3);
  for (const row of r.tasks) {
    const html = packet.files.find(file => file.name === row.calculationBook).content;
    assert.match(html,row.discipline === 'structure' ? /三维杆系静力计算书/ : /运行能耗与碳排计算记录/);
    assert.ok(html.includes('<p>输入 SHA-256：' + row.inputSHA256 + '</p>'));
    assert.ok(html.includes('<p>成果 SHA-256：' + row.resultSHA256 + '</p>'));
    assert.equal(row.calculationBookResultBinding,'matched-result-digest');
  }
});

test('same project revisions distinguish added, removed and revised work and preserve obsolete reviews',async t => {
  const {w,issue} = await fixture(t);
  w.tasks = [pump('revise'),pump('retire'),pump('keep'),task('structure.external.prepare','stale')];
  const {resultSHA256} = (await runDesignProduction(w,{createdAt})).tasks[0];
  w.reviews = [{id:'check',taskId:'revise',resultSHA256,decision:'changes-requested',
    role:'checker',reviewer:'测试校对人',date:createdAt,note:'请核对扬程'}];
  const a = await reviewProductionDelivery((await issue()).bytes);
  assert.equal(a.changeRequestCount,1);
  w.tasks[0].input.totalHeadM += 1;
  w.tasks.splice(1,1);
  w.tasks.push(pump('added'));
  w.tasks.find(t => t.id === 'stale').title = '待重新绑定的结构任务';
  const b = await reviewProductionDelivery((await issue()).bytes);
  assert.equal(b.staleReviewCount,1);
  assert.equal(b.changeRequestCount,0);
  assert.deepEqual(compareDeliveryReviews(a,b),{
    drawingFamilyComparison:{comparable:false,reason:'missing-model',rows:[],engineeringApproved:false},
    projectId:a.projectId,fromRevision:1,toRevision:2,modelChanged:false,
    added:['added'],removed:['retire'],changed:['revise','stale'],unchanged:['keep'],dependencyImpacts:[],
    reviewChanges:[{id:'check',change:'status-changed',previous:a.reviews[0],current:b.reviews[0]}],
  });
  assert.throws(() => compareDeliveryReviews(b,a),/顺序/);
  assert.throws(() => compareDeliveryReviews(a,structuredClone(b)),/先核验/);
  const other = await fixture(t);
  other.w.tasks = [pump('keep')];
  const c = await reviewProductionDelivery((await other.issue()).bytes);
  assert.equal(a.projectName,c.projectName);
  assert.throws(() => compareDeliveryReviews(a,c),/不同工程项目/);
});

test('unbound, mixed-version, modified and unsupported approval claims are rejected',async t => {
  const {w,issue} = await fixture(t);
  w.tasks = [pump('pump')];
  const packet = await issue();
  await assert.rejects(reviewProductionDelivery((await createProductionDelivery(w,{createdAt})).bytes),/冻结项目基线/);
  await assert.rejects(reviewProductionDelivery(packet.bytes,{expectedProjectId:'other'}),/指定工程/);
  await assert.rejects(reviewProductionDelivery(packet.bytes,{expectedSHA256:'0'.repeat(64)}),/发布方/);
  await assert.rejects(reviewProductionDelivery(new Uint8Array(10)),/128 MiB/);
  const manifest = {...packet.manifest,engineeringApproved:true};
  const forge = (files,modified) => createDesignArchive(files.map(f => f.name === 'manifest.json'
    ? {...f,content:JSON.stringify(modified)} : f));
  await assert.rejects(reviewProductionDelivery(forge(packet.files,manifest)),/签发声明/);
  const altered = packet.files.map(f => f.name === 'tasks/pump/calculation-book.html'
    ? {...f,content:f.content + ' '} : f);
  await assert.rejects(reviewProductionDelivery(createDesignArchive(altered)),/SHA-256/);
  w.tasks[0].input.totalHeadM += 5;
  const updated = await issue();
  const path = 'tasks/pump/calculation-book.html';
  const replaced = updated.files.find(f => f.name === path);
  const files = structuredClone(packet.files);
  files.find(f => f.name === path).content = replaced.content;
  const indexFile = files.find(f => f.name === 'delivery-index.json');
  const index = JSON.parse(indexFile.content), mixed = structuredClone(packet.manifest);
  const rehash = async (list,f) => Object.assign(list.find(item => item.name === f.name),
    {bytes:Buffer.byteLength(f.content),sha256:await sha256(f.content)});
  await rehash(index.files,replaced);
  await rehash(mixed.files,replaced);
  indexFile.content = JSON.stringify(index);
  await rehash(mixed.files,indexFile);
  await assert.rejects(reviewProductionDelivery(forge(files,mixed)),/计算书标注的输入不符/);
});

test('result labels bind new calculation books; older input-only books stay visibly limited',async t => {
  const {w,issue} = await fixture(t);
  w.tasks = [pump('pump')];
  const packet = await issue();
  const review = await reviewProductionDelivery(packet.bytes);
  const row = review.tasks[0], path = row.calculationBook;
  assert.equal(row.calculationBookResultBinding,'matched-result-digest');
  const marker = '<p>成果 SHA-256：' + row.resultSHA256 + '</p>';
  async function modified(replacement) {
    const files = structuredClone(packet.files), manifest = structuredClone(packet.manifest);
    const book = files.find(f => f.name === path), indexFile = files.find(f => f.name === 'delivery-index.json');
    assert.ok(book.content.includes(marker));
    book.content = book.content.replace(marker, replacement);
    const index = JSON.parse(indexFile.content);
    const update = async (entries, file) => Object.assign(entries.find(x=>x.name===file.name),
      {bytes:Buffer.byteLength(file.content),sha256:await sha256(file.content)});
    await update(index.files,book);
    await update(manifest.files,book);
    indexFile.content = JSON.stringify(index);
    await update(manifest.files,indexFile);
    files.find(f => f.name === 'manifest.json').content = JSON.stringify(manifest);
    return createDesignArchive(files);
  }
  const other = '0'.repeat(64);
  await assert.rejects(reviewProductionDelivery(await modified('<p>成果 SHA-256：'+other+'</p>')),/成果摘要不符/);
  await assert.rejects(reviewProductionDelivery(await modified(marker+marker)),/重复/);
  const legacy = await reviewProductionDelivery(await modified(''));
  assert.equal(legacy.tasks[0].calculationBookResultBinding,'legacy-input-only');
  assert.ok(legacy.issues.some(i=>i.includes('历史计算书仅绑定输入摘要')));
  assert.equal(legacy.independentAcceptance,false);
});
