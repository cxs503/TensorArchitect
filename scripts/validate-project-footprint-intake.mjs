/** WP-002/007. Import public synthetic files through the local project UI, then
 * independently read the original downloads and the actual task calculation. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const {values} = parseArgs({options: {output: {type: 'string'}, fixture: {type: 'string'}}});
const output = path.resolve(values.output ?? 'artifacts/project-footprint-intake-browser.json');
const fixture = path.resolve(values.fixture ?? process.env.ARCHITECT_FOOTPRINT_FIXTURE
  ?? path.join(root, 'docs/work-packages/WP-007/footprint-review-20261210'));
const sha = data => createHash('sha256').update(data).digest('hex');
const report = {format: 'tensorarchitect-project-footprint-intake-browser', startedAt: new Date().toISOString(),
  scope: 'Public synthetic DXF and review packet, fresh local Chromium context and IndexedDB.',
  engineeringApproved: false, checks: [], sources: {}, pageErrors: []};
function check(name) {
  report.checks.push(name);
  console.log('PASS ' + name);
}
const types = {'.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm'};
const server = http.createServer(async (req, res) => {
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      res.writeHead(503, {'Content-Type': 'application/json'}).end('{"available":false}');
      return;
    }
    const target = path.resolve(dist, '.' + decodeURIComponent(url.pathname));
    if (!target.startsWith(dist + path.sep)) { res.writeHead(404).end(); return; }
    const data = await fs.readFile(target);
    if (['.js', '.html'].includes(path.extname(target))) {
      const name = path.relative(root, target), hash = sha(data);
      if (report.sources[name] && report.sources[name] !== hash) report.pageErrors.push('Served file changed during test: ' + name);
      report.sources[name] = hash;
    }
    res.writeHead(200, {'Content-Type': types[path.extname(target)] ?? 'application/octet-stream', 'Cache-Control': 'no-store'})
      .end(req.method === 'HEAD' ? undefined : data);
  } catch { res.writeHead(404).end(); }
});

async function downloadedBytes(page, button) {
  const pending = page.waitForEvent('download');
  await button.click();
  const download = await pending;
  assert.equal(await download.failure(), null);
  return fs.readFile(await download.path());
}
async function productionInput(page) {
  return JSON.parse(await downloadedBytes(page, page.locator('#production-json')));
}
async function waitText(page, selector, text) {
  await page.waitForFunction(([selector, text]) => document.querySelector(selector)?.textContent.includes(text), [selector,text]);
}
async function upload(page, files, lastName) {
  await page.locator('#file-role').selectOption('other');
  await page.locator('#source-files').setInputFiles(files);
  await page.locator('#file-form button[type="submit"]').click();
  await waitText(page, '#document-list', lastName);
}
async function choose(page, selector, name) {
  const option = page.locator(selector + ' option').filter({hasText: name + ' ·'});
  const id = await option.getAttribute('value');
  assert.ok(id);
  await page.locator(selector).selectOption(id);
  return id;
}
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
const digestJSON = value => sha(canonical(value));

// Inspect the downloaded ZIP and CSV with a reader independent of the web app.
const readDelivery = String.raw`
import csv, hashlib, io, json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as package:
    assert package.testzip() is None
    get = lambda name: json.loads(package.read(name))
    manifest = get('manifest.json')
    names = package.namelist()
    assert len(names) == len(set(names)) == len(manifest['files']) + 1
    assert set(names) == {'manifest.json'} | {item['name'] for item in manifest['files']}
    index = get('delivery-index.json')
    baseline = get(index['baselineFile'])
    for item in manifest['files'] + index['files']:
        content = package.read(item['name'])
        assert len(content) == item['bytes'] and hashlib.sha256(content).hexdigest() == item['sha256']
    assert manifest['projectBaseline']['sha256'] == index['baselineSHA256'] == hashlib.sha256(package.read(index['baselineFile'])).hexdigest()
    assert baseline['project'] == index['project'] and baseline['production'] == index['production']
    assert not index['engineeringApproved'] and not manifest['engineeringApproved']
    assert not index['readyForConstruction'] and not manifest['readyForConstruction']
    execution = get('production-report.json')
    task, = index['tasks']
    run, = execution['tasks']
    assert baseline['production']['workspaceSHA256'] == execution['workspaceSHA256']
    assert task['status'] == run['status'] == 'requires-correction'
    assert get(task['execution']) == run
    folder = task['execution'].rsplit('/', 1)[0] + '/'
    assert get(folder + 'resolved-input.json') == run['input']
    assert task['inputSHA256'] == run['inputSHA256'] and task['resultSHA256'] == run['resultSHA256']
    assert task['inputSHA256'] in package.read(task['calculationBook']).decode()
    table = next(t for t in get(folder + 'tables-index.json') if t['id'] == 'source-footprint')
    headers, cells = csv.reader(io.StringIO(package.read(folder + table['file']).decode('utf-8-sig')))
    data = dict(zip([column['key'] for column in table['columns']], cells, strict=True))
    assert len(headers) == len(cells) and float(data['measuredAreaM2']) == 15 and not data['areaM2']
    print(json.dumps({'projectId': baseline['project']['id'], 'workspaceSHA256': execution['workspaceSHA256'],
        'taskId': run['id'], 'status': run['status'], 'sources': execution['sources'],
        'inputSHA256': task['inputSHA256'], 'resultSHA256': task['resultSHA256'],
        'measuredAreaM2': float(data['measuredAreaM2']), 'downstreamAreaM2': run['result']['results']['totals']['spaceAreaM2'],
        'fileCount': len(names), 'engineeringApproved': manifest['engineeringApproved'],
        'readyForConstruction': manifest['readyForConstruction']}))
`;

let page, browser;
try {
  const dxfName = 'synthetic-floor.dxf', packetName = 'packet.json', wrongName = 'different-source.dxf';
  const [dxf, json] = await Promise.all([fs.readFile(path.join(fixture, dxfName)), fs.readFile(path.join(fixture, packetName))]);
  const packet = JSON.parse(json);
  const wrong = Buffer.from(dxf.toString('utf8').replace(/(\s*0\s*\nEOF\s*)$/, '\n999\nIndependent synthetic comment\n$1'));
  assert.notEqual(sha(wrong), sha(dxf));
  assert.equal(sha(dxf), packet.sourceSHA256);
  report.fixtures = {[dxfName]: sha(dxf), [packetName]: sha(json), [wrongName]: sha(wrong)};
  const entry = process.env.ARCHITECT_PLAYWRIGHT_ENTRY ?? process.env.NATIVE_PLAYWRIGHT_ENTRY;
  const {chromium} = await import(entry ? pathToFileURL(entry).href : 'playwright');
  const launch = {headless: true, args: ['--no-sandbox'], executablePath: process.env.ARCHITECT_CHROMIUM_PATH};
  if (process.env.ARCHITECT_CHROMIUM_MODULE) {
    const packaged = (await import(pathToFileURL(process.env.ARCHITECT_CHROMIUM_MODULE).href)).default;
    launch.executablePath = await packaged.executablePath();
    launch.args = packaged.args;
  }
  await new Promise((resolve, reject) => {server.once('error', reject); server.listen(0, '127.0.0.1', resolve);});
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch(launch);
  report.browser = browser.version();
  const context = await browser.newContext({acceptDownloads: true, serviceWorkers: 'block'});
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  context.on('page', tab => tab.on('pageerror', err => report.pageErrors.push(err.message)));
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(origin + '/project-intake.html');
  await waitText(page, '#intake-notice', '项目工具已就绪');
  const projectName = '公开合成 DXF 资料交接';
  await page.locator('#new-project-name').fill(projectName);
  await page.locator('#project-create button[type="submit"]').click();
  await page.waitForURL(url => url.searchParams.has('platformProject'));
  await waitText(page, '#project-title', projectName);
  const intakeURL = page.url(), projectId = new URL(intakeURL).searchParams.get('platformProject');
  await upload(page, [
    {name: dxfName, mimeType: 'application/dxf', buffer: dxf},
    {name: packetName, mimeType: 'application/json', buffer: json},
    {name: wrongName, mimeType: 'application/dxf', buffer: wrong}
  ], wrongName);
  for (const [name, data] of [[dxfName, dxf], [packetName, json]]) {
    const row = page.locator('#document-list tr').filter({hasText: name});
    assert.deepEqual(await downloadedBytes(page, row.locator('[data-download-source]')), data);
  }
  check('Original DXF and JSON downloads are byte-for-byte identical to the uploaded fixtures');
  const packetId = await choose(page, '#footprint-packet', packetName);
  await choose(page, '#footprint-original', wrongName);
  await page.locator('#footprint-check').click();
  await waitText(page, '#intake-notice', '摘要不同');
  assert.equal(await page.locator('#footprint-continue').isHidden(), true);
  assert.equal(await page.locator('#footprint-summary').textContent(), '');
  report.wrongOriginal = await page.locator('#intake-notice').textContent();
  check('A different valid DXF blocks handoff and exposes no successful preview');

  const sourceId = await choose(page, '#footprint-original', dxfName);
  await page.locator('#footprint-check').click();
  await page.locator('#footprint-continue').waitFor({state: 'visible'});
  const preview = await page.locator('#footprint-summary').textContent();
  for (const expected of [dxfName, 'L02', '合成研究室', '15 m²', '0.001 m']) assert.ok(preview.includes(expected));
  const omissions = JSON.parse(await page.locator('#footprint-omissions pre').textContent());
  assert.deepEqual(omissions.unselectedGeometry, packet.boundary.selectionScope.unselectedGeometry);
  assert.deepEqual(omissions.sourceOmissions, packet.boundary.sourceOmissions);
  assert.ok(omissions.unselectedGeometry.length && omissions.sourceOmissions.length);
  report.preview = {summary: preview, unselected: omissions.unselectedGeometry.length, omissions: omissions.sourceOmissions.length};
  check('Project preview retains the floor, room label, millimetre scale, net area, unselected geometry and omissions');

  await page.locator('#footprint-continue').click();
  await page.waitForURL(url => url.pathname === '/design-production.html' && url.hash.startsWith('#dxf-review?'));
  await waitText(page, '#production-footprint-summary', '15 m²');
  const handoff = new URL(page.url()), query = new URLSearchParams(handoff.hash.slice('#dxf-review?'.length));
  assert.equal(handoff.searchParams.get('platformProject'), projectId);
  assert.equal(query.get('source'), sourceId);
  assert.equal(query.get('packet'), packetId);
  const intakeId = query.get('intake'), revision = query.get('revision');
  assert.ok(intakeId && Number(revision) > 0);
  assert.equal((await productionInput(page)).tasks.length, 0);
  check('Opening the handoff preserves project and document IDs and creates zero tasks before explicit confirmation');

  await page.locator('#production-footprint-add').click();
  await waitText(page, '#production-notice', '已添加待审面积任务');
  const work = await productionInput(page);
  assert.equal(work.tasks.length, 1);
  assert.equal(work.sources.length, 2);
  const [task] = work.tasks;
  const original = work.sources.find(s => s.name === dxfName), review = work.sources.find(s => s.name === packetName);
  for (const [ref, docId, data] of [[original, sourceId, dxf], [review, packetId, json]]) {
    assert.equal(ref.sha256, sha(data));
    assert.equal(ref.status, 'received');
    assert.equal(ref.version, revision);
    assert.deepEqual(ref.intakeRef, {projectId, intakeId, documentId: docId});
    assert.ok(ref.note.includes(intakeId) && ref.note.includes(docId));
  }
  assert.equal(task.toolId, 'architecture.schedules');
  assert.equal(task.basis.status, 'provisional');
  assert.ok(task.basis.source.includes(review.id) && task.basis.source.includes(review.sha256));
  assert.deepEqual(task.bindings, []);
  assert.deepEqual(task.input, {...packet.taskInput, sourceFootprint: {...packet.taskInput.sourceFootprint, sourceId: original.id}});
  assert.equal(task.input.sourceFootprint.reviewStatus, 'pending');
  report.handoff = {projectId, intakeId, revision, taskId: task.id, sources: work.sources};
  check('One pending area task links by digest to both project documents and retains the packet geometry');
  await page.locator('#production-footprint-add').click();
  await waitText(page, '#production-notice', '已有同一来源任务');
  assert.deepEqual(await productionInput(page), work);
  check('Repeating the explicit transfer leaves the complete workspace, sources and task revision identical');
  async function run() {
    await page.locator('#production-run').click();
    const pre = page.locator('#production-results .production-result').filter({hasText: task.title}).locator('pre');
    await pre.waitFor({state: 'attached'});
    const evidence = JSON.parse(await pre.textContent());
    const results = evidence.result.results, room = results.rooms[0];
    assert.equal(room.measuredAreaM2, 6 * 3 - 1.5 * 2);
    assert.equal(room.annotationAreaM2, 15);
    assert.equal(room.areaM2, null);
    assert.equal(results.totals.spaceAreaM2, null);
    assert.equal(results.areaEligibleForProvisionalBinding, false);
    assert.equal(room.source.reviewStatus, 'pending');
    assert.equal(room.source.sourceSHA256, original.sha256);
    assert.deepEqual(evidence.result.quantities, []);
    assert.ok((await pre.locator('xpath=ancestor::article').locator('h3').textContent()).includes('需要修正'));
    assert.equal(evidence.inputSHA256, digestJSON({toolId: task.toolId, input: task.input, basis: task.basis, parameterRecords: [],
      upstream: [], projectKey: null, objectIds: task.objectIds, spaceIds: task.spaceIds, footprintSource: original}));
    assert.equal(evidence.resultSHA256, digestJSON({inputSHA256: evidence.inputSHA256, result: evidence.result}));
    return {measuredAreaM2: room.measuredAreaM2, downstreamAreaM2: results.totals.spaceAreaM2, eligible: results.areaEligibleForProvisionalBinding,
      inputSHA256: evidence.inputSHA256, resultSHA256: evidence.resultSHA256};
  }
  report.calculation = await run();
  check('Executed room area is 18 minus 3 = 15 m², with null downstream area and independently verified input/result hashes');
  await page.locator('#production-save').click();
  await waitText(page, '#production-save-state', '已保存到项目');
  await page.reload();
  await waitText(page, '#production-save-state', '已恢复本项目生产输入');
  await waitText(page, '#production-footprint-summary', '15 m²');
  assert.deepEqual(await productionInput(page), work);
  assert.deepEqual(await run(), report.calculation);
  check('Reload restores the saved IndexedDB inputs exactly and recomputation reproduces both digests');

  const archive = await downloadedBytes(page, page.locator('#production-export'));
  const archiveName = path.parse(output).name + '-delivery.zip';
  const archivePath = path.join(path.dirname(output), archiveName);
  await fs.mkdir(path.dirname(output), {recursive: true});
  await fs.writeFile(archivePath, archive);
  const delivery = JSON.parse(execFileSync(process.env.CODEX_PRIMARY_RUNTIME_PYTHON ?? 'python3',
    ['-c', readDelivery, archivePath], {encoding: 'utf8'}));
  assert.equal(delivery.projectId, projectId);
  assert.equal(delivery.taskId, task.id);
  assert.equal(delivery.workspaceSHA256, digestJSON(work));
  assert.equal(delivery.inputSHA256, report.calculation.inputSHA256);
  assert.equal(delivery.resultSHA256, report.calculation.resultSHA256);
  assert.equal(delivery.downstreamAreaM2, null);
  assert.deepEqual(delivery.sources, work.sources);
  report.delivery = {archiveName, sha256: sha(archive), ...delivery};
  check('Real delivery ZIP retains project baseline, source and task digests, pending correction, and 15 m² CSV with blank downstream area');

  const writer = await context.newPage();
  await writer.goto(intakeURL);
  await waitText(writer, '#project-title', projectName);
  await upload(writer, {name: 'revision-note.txt', mimeType: 'text/plain', buffer: Buffer.from('Public synthetic revision')}, 'revision-note.txt');
  await waitText(writer, '#intake-notice', '资料已保存');
  await page.locator('#production-footprint-add').click();
  await waitText(page, '#production-error', '资料修订已变化');
  report.staleAtClick = await page.locator('#production-error').textContent();
  assert.deepEqual(await productionInput(page), work);
  await page.reload();
  await waitText(page, '#production-error', '资料修订已变化');
  report.staleAtReopen = await page.locator('#production-error').textContent();
  assert.equal(await page.locator('#production-footprint-add').isDisabled(), true);
  assert.deepEqual(await productionInput(page), work);
  check('A real second-tab intake edit blocks both an already-open confirmation and a reopened stale link');

  // Establish that the unrelated edit alone still permits this saved task's
  // delivery. Then remove only the original bytes in this disposable database.
  // Retaining both revisions distinguishes missing evidence from stale links.
  const currentProduction = new URL(handoff);
  currentProduction.hash = '';
  await page.goto(currentProduction.href);
  await waitText(page, '#production-save-state', '已恢复本项目生产输入');
  assert.deepEqual(await run(), report.calculation);
  const afterEditExport = await downloadedBytes(page, page.locator('#production-export'));
  assert.equal(afterEditExport.toString('ascii', 0, 2), 'PK');
  const removal = await page.evaluate(async ({intakeId, sourceId}) => {
    const database = await new Promise((resolve, reject) => {
      const open = indexedDB.open('tensorarchitect-project-intake-v1', 1);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = database.transaction('projects', 'readwrite'), store = tx.objectStore('projects');
        const read = store.get(intakeId);
        let evidence;
        read.onsuccess = () => {
          const row = read.result, originalFile = row.files.find(file => file.documentId === sourceId);
          if (!originalFile) { tx.abort(); return; }
          const remaining = row.files.filter(file => file.documentId !== sourceId);
          evidence = {storageRevision: row.storageRevision, dossierRevision: row.dossier.sourceRevision,
            removedBytes: originalFile.bytes.byteLength, originalFileCount: row.files.length, remainingFileCount: remaining.length};
          store.put({...row, files: remaining});
        };
        tx.oncomplete = () => resolve(evidence);
        tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Unable to remove the synthetic original'));
      });
    } finally { database.close(); }
  }, {intakeId, sourceId});
  assert.equal(removal.removedBytes, dxf.length);
  assert.equal(removal.originalFileCount - removal.remainingFileCount, 1);
  const unexpectedDownloads = [];
  page.on('download', event => unexpectedDownloads.push(event.suggestedFilename()));
  await page.locator('#production-export').click();
  await waitText(page, '#production-error', '交付来源原件缺失或已变化');
  assert.deepEqual(unexpectedDownloads, []);
  report.missingOriginal = {simulation: 'Removed only the DXF byte row in the disposable Chromium IndexedDB; kept both revision numbers and the document registration.',
    afterUnrelatedEditZIP: sha(afterEditExport), ...removal, message: await page.locator('#production-error').textContent(), downloads: unexpectedDownloads};
  check('Unrelated dossier revision permits export; removal of just the registered original bytes blocks the next ZIP at unchanged revisions');
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = error.stack ?? String(error);
  if (page && !page.isClosed()) report.visibleMessages = await page.locator('#intake-notice,#production-notice,#production-error').allTextContents().catch(() => []);
  console.error(report.error, report.visibleMessages);
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (server.listening) await new Promise(resolve => server.close(resolve));
  report.finishedAt = new Date().toISOString();
  await fs.mkdir(path.dirname(output), {recursive: true});
  await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(output);
}
