/** WP-004/005/006/013. Public synthetic single-pipe change through the real BIM
 * editor, project task form, local storage and downloaded stage packages. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const args = process.argv.slice(2);
const output = path.resolve(args.includes('--output') ? args[args.indexOf('--output') + 1] : 'artifacts/project-drainage-change-browser.json');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const startedAt = new Date().toISOString();
const directory = output.replace(/\.json$/i, '') + '-' + startedAt.replace(/[:.]/g, '-');
const report = {format: 'tensorarchitect-project-drainage-change-browser', startedAt, checks: [], packages: [], sourceSHA256: {}, pageErrors: [], unexpectedRequests: [],
  scope: 'Synthetic circular pipe, prescribed conditions, browser-local BIM edit and independent stage archive readback.', engineeringApproved: false, receivingCADVerified: false};
const pipeId = 'TEST-DRAINAGE-01';
const conditions = {direction: 'start-to-end', geometrySource: 'Synthetic measured endpoints for QA',
  serviceSource: 'Synthetic gravity service and flow direction', demandM3s: 0.005, demandSource: 'Synthetic prescribed flow',
  manningN: 0.013, roughnessSource: 'Synthetic pipe roughness', maxFillRatio: 0.5, fillLimitSource: 'Synthetic half-full service limit'};
function check(message) {
  report.checks.push(message);
  console.log('PASS ' + message);
}
const mime = {'.js': 'text/javascript', '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm'};
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (!['GET', 'HEAD'].includes(req.method)) {
    report.unexpectedRequests.push([req.method, pathname]); res.writeHead(405).end(); return;
  }
  if (pathname.startsWith('/api/')) { res.writeHead(503, {'Content-Type': 'application/json'}).end('{"available":false}'); return; }
  const file = path.resolve(dist, '.' + decodeURIComponent(pathname));
  if (!file.startsWith(dist + path.sep) || !fs.statSync(file, {throwIfNoEntry: false})?.isFile()) { res.writeHead(404).end(); return; }
  const bytes = fs.readFileSync(file), relative = path.relative(root, file), sha = digest(bytes);
  if (report.sourceSHA256[relative] && report.sourceSHA256[relative] !== sha) report.unexpectedRequests.push(['source changed', relative]);
  report.sourceSHA256[relative] = sha;
  res.writeHead(200, {'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store'}).end(req.method === 'HEAD' ? undefined : bytes);
});

// Read ZIP bytes through Python stdlib, independently of the product serializer.
// Decode actual CAD line entities and actual CSV cells, not just file names.
const readback = String.raw`
import csv, hashlib, io, json, math, sys, zipfile
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
class Book(HTMLParser):
    def __init__(self):
        super().__init__(); self.pre=None; self.records=[]; self.links=[]
    def handle_starttag(self, tag, attrs):
        if tag=='pre': self.pre=[]
        if tag=='a': self.links.append(dict(attrs).get('href'))
    def handle_data(self, data):
        if self.pre is not None: self.pre.append(data)
    def handle_endtag(self, tag):
        if tag=='pre' and self.pre is not None:
            self.records.append(json.loads(''.join(self.pre))); self.pre=None
with zipfile.ZipFile(sys.argv[1]) as z:
    assert z.testzip() is None
    get=lambda name: json.loads(z.read(name))
    sha=lambda name: hashlib.sha256(z.read(name)).hexdigest()
    manifest=get('manifest.json'); names=z.namelist()
    assert len(names)==len(set(names)) and len(names)==len(manifest['files'])+1
    assert set(names)=={f['name'] for f in manifest['files']}|{'manifest.json'}
    index=get('delivery-index.json'); base=get('project-baseline.json')
    for f in manifest['files']+index['files']:
        assert len(z.read(f['name']))==f['bytes'] and sha(f['name'])==f['sha256'], f['name']
    assert index['baselineSHA256']==sha('project-baseline.json')==manifest['projectBaseline']['sha256']
    assert all(base[k]==index[k] for k in ('project','production','model'))
    assert not index['engineeringApproved'] and not index['readyForConstruction']
    execution=get('production-report.json')
    assert base['production']['workspaceSHA256']==execution['workspaceSHA256']
    task,=index['tasks']; run,=execution['tasks']
    assert get(task['execution'])==run and task['status']==run['status']=='calculated'
    folder=task['execution'].rsplit('/',1)[0]
    assert get(folder+'/resolved-input.json')==run['input']
    result=run['result']['results']; a=result['association']
    bookname=task['calculationBook']; html=z.read(bookname).decode(); book=Book(); book.feed(html)
    assert task['inputSHA256'] in html
    inline=run['input'] in book.records and result in book.records
    assert inline or (task['resultSHA256'] in html and {'resolved-input.json','execution.json'}<=set(book.links))
    csvname=folder+'/tables/gravity-drainage-summary.csv'
    rows=list(csv.reader(io.StringIO(z.read(csvname).decode('utf-8-sig'))))
    data={r[0]:r[1] for r in rows[1:]}
    assert data['管段']==a['objectId'] and float(data['坡度'])==a['slope'] and float(data['容量'])==result['analysis']['capacity']['flowM3s']
    drawing_index=get('drawing-index.json'); projections={}
    for files in task['drawings']:
        sheet=next(s for s in drawing_index if s['id']==files['id'])
        if sheet['kind']!='measured-geometry': continue
        ref=next(r for r in sheet['sourceReferences'] if 'diagramId' in r)
        assert ref['sourceUnit']=='m' and sheet['sourceInputSHA256']==task['inputSHA256']
        svg=ET.fromstring(z.read(files['svg']))
        meta=json.loads(svg.find('{http://www.w3.org/2000/svg}metadata').text)
        assert meta['sourceInputSHA256']==task['inputSHA256'] and meta['sourceReferences']==sheet['sourceReferences']
        raw=z.read(files['dxf']).decode('ascii').splitlines(); assert raw[-2:]==['0','EOF'] and len(raw)%2==0
        entities=[]; entity={}
        for code,value in zip(raw[::2],raw[1::2]):
            code=code.strip()
            if code=='0':
                entities.append(entity); entity={}
            entity[code]=value
        lines=[tuple(float(e[c]) for c in ('10','20','11','21')) for e in entities if e.get('0')=='LINE' and e.get('8')=='TA_GEOMETRY']
        assert len(lines)==ref['sourceLineCount'] and lines
        svg_lines=[tuple(float(e.attrib[k]) for k in ('x1','y1','x2','y2')) for e in svg.iter('{http://www.w3.org/2000/svg}line')]
        for x1,y1,x2,y2 in lines:
            assert any(all(abs(v-u)<1e-4 for v,u in zip(line,(x1,297-y1,x2,297-y2))) for line in svg_lines)
        projections[ref['diagramId']]={'origin':ref['sourceOrigin'],'scale':ref['scale'],'lines':lines,'dxfSHA256':sha(files['dxf']),'svgSHA256':sha(files['svg'])}
    print(json.dumps({'projectId':base['project']['id'],'model':base['model'],'workspaceSHA256':base['production']['workspaceSHA256'],
      'taskId':task['id'],'inputSHA256':task['inputSHA256'],'resultSHA256':task['resultSHA256'],'csvSHA256':sha(csvname),
      'bookSHA256':sha(bookname),'fileCount':len(names),'association':a,'capacity':result['analysis']['capacity']['flowM3s'],
      'operatingDepth':result['analysis']['operating']['depthM'],'projections':projections}))
`;

function verifyPacket(packet, fixture, revision, downstreamZ) {
  const a = packet.association;
  assert.equal(packet.projectId, fixture.projectId);
  assert.equal(packet.model.documentId, fixture.documentId);
  assert.equal(packet.model.revision, revision);
  assert.equal(a.objectId, pipeId);
  assert.equal(a.systemId, 'TEST-DRAIN');
  assert.equal(a.direction, conditions.direction);
  assert.equal(a.serviceSource, conditions.serviceSource);
  const near = (v, ref) => assert.ok(Number.isFinite(v) && Math.abs(v - ref) < 1e-8 * Math.max(1, Math.abs(ref)), v + ' vs ' + ref);
  const [x,y,z] = fixture.origin;
  assert.deepEqual(a.upstreamCenterM, [x+2,y+8,z+2.7]);
  assert.deepEqual(a.downstreamCenterM, [x+12,y+8,z+downstreamZ]);
  const drop = 2.7-downstreamZ, slope = drop/10, diameter=0.2;
  near(a.innerDiameterM, diameter); near(a.dropM, drop); near(a.slope, slope);
  const expected = Math.PI*diameter**2/8*(diameter/4)**(2/3)*Math.sqrt(slope)/conditions.manningN;
  near(packet.capacity, expected);
  const plan = packet.projections['gravity-drainage-plan'], profile = packet.projections['gravity-drainage-profile'];
  assert.ok(plan && profile, 'Stage delivery must include actual plan and longitudinal profile geometry');
  function expectedLine(drawing, dx, dy) {
    const factor=1000/drawing.scale;
    return drawing.lines.find(([x1,y1,x2,y2])=>Math.abs((x2-x1)-dx*factor)<1e-4 && Math.abs((y2-y1)-dy*factor)<1e-4);
  }
  assert.ok(expectedLine(plan,10,0), 'XY projection of synthetic pipe must stay horizontal');
  assert.ok(expectedLine(profile,10,-drop), 'CAD profile must use the actual downstream elevation');
  // Recentered sheet geometry alone cannot communicate an absolute elevation.
  near(profile.origin[1], z+downstreamZ);
}

let browser, page;
try {
  fs.mkdirSync(directory, {recursive:true});
  const entry=process.env.ARCHITECT_PLAYWRIGHT_ENTRY??process.env.NATIVE_PLAYWRIGHT_ENTRY;
  if(!entry) throw new Error('Set ARCHITECT_PLAYWRIGHT_ENTRY to the Playwright entry');
  const {chromium}=await import(pathToFileURL(entry).href);
  const launch={headless:true,args:['--no-sandbox'],executablePath:process.env.ARCHITECT_CHROMIUM_PATH};
  if(process.env.ARCHITECT_CHROMIUM_MODULE) {
    const module=(await import(pathToFileURL(process.env.ARCHITECT_CHROMIUM_MODULE).href)).default;
    launch.executablePath=await module.executablePath(); launch.args=module.args;
  }
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch(launch); report.browser=browser.version();
  const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true,serviceWorkers:'block'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  context.on('page',tab=>tab.on('pageerror',error=>report.pageErrors.push(error.message)));
  page=await context.newPage();
  page.setDefaultTimeout(18000);
  const downloadEvents=[];
  page.on('download',event=>downloadEvents.push(event.suggestedFilename()));
  await page.goto(origin+'/design-production.html');
  const fixture=await page.evaluate(async pipeId=>{
    const {createBimProject}=await import('/core/bim-model.js');
    const {openBuildingLibrary}=await import('/core/building-library.js');
    const {openPlatformProjectLibrary}=await import('/core/platform-project.js');
    const model=createBimProject({id:'SYNTHETIC-DRAINAGE-CHANGE',name:'公开合成排水变更验收',floorCount:1});
    const level=model.levels[0],building=model.buildings.find(b=>b.id===level.buildingId);
    model.bim.systems.push({id:'TEST-DRAIN',name:'合成排水系统',discipline:'plumbing',description:'合成验证'});
    model.bim.elements.push({id:pipeId,name:'合成排水管',category:'pipe',levelId:level.id,typeId:null,materialId:null,systemId:'TEST-DRAIN',phase:'new',locked:false,description:'合成验证',classification:null,properties:[],
      geometry:{kind:'segment',start:[2,8,2.7],end:[12,8,2.6],section:'circle',diameter:.22,wallThickness:.01}});
    const lib=await openBuildingLibrary(),projects=await openPlatformProjectLibrary();
    try {
      const doc=await lib.create(model);
      const project=await projects.ensureProjectForAlias({kind:'building',id:doc.id,scope:'local'},{name:model.name});
      return {documentId:doc.id,projectId:project.id,docSHA256:doc.sha256,origin:[building.x,building.y,level.elevation]};
    } finally {lib.close();projects.close();}
  },pipeId);
  report.fixture=fixture;
  const query=new URLSearchParams({platformProject:fixture.projectId,project:fixture.documentId});
  await page.goto(origin+'/design-production.html?'+query);
  await page.waitForFunction(()=>document.querySelector('#production-model')?.textContent.includes('公开合成排水变更验收'));
  const selectPipe=async()=>{
    await page.locator('#production-drainage-preview').click();
    await page.locator('#production-drainage-object').selectOption(pipeId);
  };
  const run=async()=>{
    await page.locator('#production-run').click();
    await page.waitForFunction(()=>!document.querySelector('#production-run').disabled && !document.querySelector('#production-report').disabled);
    return page.locator('[data-task-status]').allTextContents();
  };
  const packet=async(name)=>{
    const pending=page.waitForEvent('download');
    await page.locator('#production-export').click();
    const download=await pending, file=path.join(directory,name+'.zip');
    await download.saveAs(file); assert.equal(await download.failure(),null);
    const result=JSON.parse(execFileSync(process.env.CODEX_PRIMARY_RUNTIME_PYTHON||'python3',['-c',readback,file],{encoding:'utf8'}));
    report.packages.push({name,zipSHA256:digest(fs.readFileSync(file)),...result});
    return result;
  };
  await selectPipe();
  await page.locator('#production-drainage-apply').click();
  const task=page.locator('#production-tasks [data-task]');
  await task.waitFor();
  assert.equal(await task.count(),1);
  const taskId=await task.getAttribute('data-task');
  const taskInput=async()=>JSON.parse(await task.locator('[data-task-field="input"]').inputValue());
  assert.match((await run()).join(' '),/待补|阻断/);
  const form=task.locator('details').filter({has:page.getByText('参数表单',{exact:true})});
  if(await form.getAttribute('open')===null) await form.locator('summary').click();
  for(const [key,value] of Object.entries(conditions)) {
    const input=form.locator("[data-input-path='"+JSON.stringify([key])+"']");
    if(await input.evaluate(el=>el.tagName)==='SELECT') await input.selectOption(String(value)); else await input.fill(String(value));
  }
  const firstInput=await taskInput();
  for(const [key,value] of Object.entries(conditions)) assert.equal(firstInput[key],value,key);
  await selectPipe(); await page.locator('#production-drainage-apply').click();
  await page.waitForFunction(()=>document.querySelector('#production-drainage-status').textContent.includes('已打开同版任务'));
  assert.equal(await task.count(),1); assert.deepEqual(await taskInput(),firstInput);
  check('Current saved pipe selection prepares one task; missing conditions block calculation, all supplied values are editable in the task form');
  assert.deepEqual(await run(),['已计算']);
  const first=await packet('before-change'); verifyPacket(first,fixture,1,2.6);
  assert.equal(first.model.sha256,fixture.docSHA256);
  check('First stage ZIP matches the project and pipe, analytical half-full Manning capacity, actual CSV, book, plan and longitudinal CAD geometry');

  const editor=await context.newPage();
  await editor.goto(origin+'/bim.html?'+query);
  await editor.locator('[data-select-object="'+pipeId+'"]').click();
  const zfield=editor.locator('#object-form [name="ez"]');
  assert.equal(Number(await zfield.inputValue()),2.6);
  await zfield.fill('2.3'); await editor.locator('#object-form button[type="submit"]').click();
  await editor.waitForFunction(async({id,pipeId})=>{
    const {openBuildingLibrary}=await import('/core/building-library.js'),library=await openBuildingLibrary();
    try {const record=await library.get(id);return record.revision>1 && record.project.bim.elements.find(e=>e.id===pipeId).geometry.end[2]===2.3;}finally{library.close();}
  },{id:fixture.documentId,pipeId});
  const total=downloadEvents.length;
  await page.locator('#production-export').click();
  await page.waitForFunction(()=>!document.querySelector('#production-export').disabled && document.querySelector('#production-error').textContent.includes('BIM 已变化'));
  assert.equal(downloadEvents.length,total);
  check('Editing only the downstream Z in a second live BIM editor saves the new model revision and blocks downloading the old result in the original tab');

  await page.locator('#production-rebind').click();
  await page.waitForFunction(()=>document.querySelector('#production-notice').textContent.includes('相关任务已显式接续'));
  assert.equal(await page.locator('#production-export').isDisabled(),true);
  assert.match((await run()).join(' '),/待补|阻断|过期/);
  await selectPipe();
  const confirmation=page.locator('#production-drainage-confirm');
  assert.equal(await confirmation.isChecked(),false);
  assert.equal(await page.locator('#production-drainage-apply').isDisabled(),true);
  await confirmation.check(); await page.locator('#production-drainage-apply').click();
  await page.waitForFunction(()=>document.querySelector('#production-export').disabled);
  assert.equal(await task.count(),1); assert.equal(await task.getAttribute('data-task'),taskId);
  const newInput=await taskInput();
  for(const [key,value] of Object.entries(conditions)) assert.equal(newInput[key],value,key);
  assert.notEqual(firstInput.expectedProjectSHA256,newInput.expectedProjectSHA256);
  assert.deepEqual(await run(),['已计算']);
  const changed=await packet('after-change'); verifyPacket(changed,fixture,2,2.3);
  assert.equal(first.taskId,changed.taskId); assert.notEqual(first.model.sha256,changed.model.sha256);
  for(const key of ['inputSHA256','resultSHA256','workspaceSHA256','csvSHA256','bookSHA256']) assert.notEqual(first[key],changed[key],key);
  assert.deepEqual(first.projections['gravity-drainage-plan'].lines,changed.projections['gravity-drainage-plan'].lines);
  assert.notDeepEqual(first.projections['gravity-drainage-profile'].lines,changed.projections['gravity-drainage-profile'].lines);
  assert.ok(Math.abs(changed.capacity/first.capacity-2)<1e-10 && changed.operatingDepth<first.operatingDepth);
  check('Explicit review updates the original task: fourfold slope doubles capacity, changes profile and calculation book, preserves XY location and original inputs');

  await page.locator('#production-save').click();
  await page.waitForFunction(()=>document.querySelector('#production-save-state').textContent.includes('已保存到项目'));
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#production-save-state').textContent.includes('已恢复本项目生产输入'));
  assert.equal(await page.locator('#production-export').isDisabled(),true);
  assert.equal(await page.locator('#production-report').isDisabled(),true);
  assert.deepEqual(await taskInput(),newInput);
  assert.deepEqual(await run(),['已计算']);
  const restored=await packet('restored'); verifyPacket(restored,fixture,2,2.3);
  for(const key of ['inputSHA256','resultSHA256','workspaceSHA256']) assert.equal(restored[key],changed[key],key);
  check('Reload restores exactly the saved task input and identity; a fresh run and independent package readback reproduce the revised result');
  assert.deepEqual(report.pageErrors,[]); assert.deepEqual(report.unexpectedRequests,[]);
  for(const [file,sha] of Object.entries(report.sourceSHA256)) assert.equal(digest(fs.readFileSync(path.join(root,file))),sha,file);
  report.status='passed';
} catch(error) {
  report.status='failed'; report.failure=error.stack??String(error); process.exitCode=1;
  if(page && !page.isClosed()) {
    report.ui=await page.evaluate(()=>Object.fromEntries(['production-drainage-status','production-error','production-notice','production-state','production-save-state'].map(id=>[id,document.getElementById(id)?.textContent]))).catch(()=>null);
    await page.screenshot({path:path.join(directory,'failure.png')}).catch(()=>{});
  }
} finally {
  report.finishedAt=new Date().toISOString();
  if(report.status==='failed') fs.writeFileSync(path.join(directory,'failure.json'),JSON.stringify(report,null,2)+'\n');
  fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
  await browser?.close();
  if(server.listening) await new Promise(resolve=>server.close(resolve));
  console.log(JSON.stringify({status:report.status,checks:report.checks.length,output,error:report.failure?.split('\n')[0]}));
}
