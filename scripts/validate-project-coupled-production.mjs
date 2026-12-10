/** WP-004 / WP-006 / WP-010, SCN-018: existing project UI -> actual coupled
 * solvers -> current-input stage ZIP. Public synthetic analytical inputs only.
 * Uses real Chromium, IndexedDB and downloads; never injects solver results.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=path.resolve(import.meta.dirname,'..'),args=process.argv.slice(2);
const option=(name,fallback)=>{const i=args.indexOf(name);if(i<0)return fallback;if(!args[i+1]||args[i+1].startsWith('--'))throw new Error('Missing value for '+name);return args[i+1];};
const output=path.resolve(option('--output','artifacts/project-coupled-production-browser.json'));
const stem=output.replace(/\.json$/i,''),startedAt=new Date().toISOString(),stamp=startedAt.replace(/[:.]/g,'-');
const downloadDirectory=stem+'-'+stamp+'-downloads',sourceScript='scripts/validate-project-coupled-production.mjs';
const hash=value=>createHash('sha256').update(value).digest('hex'),scriptSHA256=hash(fs.readFileSync(path.join(root,sourceScript)));
const canonical=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(canonical).join(',')+']':'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
const objectHash=value=>hash(canonical(value)),filePath=file=>file.startsWith(root+path.sep)?path.relative(root,file):file;
const report={format:'tensorarchitect-project-coupled-production-browser',schemaVersion:1,startedAt,
  scope:'Local HTTP, actual Chromium and IndexedDB; existing project shell, production tool filter, complete JSON editors and actual two coupled solvers. Public four-column analytical fixtures, no BIM-derived analytical model. Independent Python ZIP/CSV/CAD inspection and byte hashing. No private input, remote model, cloud project write, engineering signoff or complete-building acceptance.',
  traceability:{issue:73,workPackages:['WP-004','WP-006','WP-010'],scenario:'SCN-018'},
  engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,productionWrites:false,
  command:{executable:process.execPath,arguments:process.argv.slice(1),runtimeEnvironment:Object.fromEntries(['ARCHITECT_PLAYWRIGHT_ENTRY','NATIVE_PLAYWRIGHT_ENTRY','ARCHITECT_CHROMIUM_PATH','ARCHITECT_CHROMIUM_MODULE','CODEX_PRIMARY_RUNTIME_PYTHON'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]))},
  checks:[],pageErrors:[],serverMutations:[],unavailableAPIReads:[],blockedExternalRequests:[],downloads:[],sourceChanges:[]};
const check=(name,details={})=>{report.checks.push({name,status:'passed',...details});console.log('PASS '+name);};
// Match the existing kernel's analytical and equilibrium tolerances.
const near=(actual,expected,tolerance=1e-6)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<=tolerance*Math.max(1e-12,Math.abs(expected)),`${actual} != ${expected}`);
const servedSources=new Map(),mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg','.txt':'text/plain'};
const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(!['GET','HEAD'].includes(req.method)){report.serverMutations.push({method:req.method,path:pathname});res.writeHead(405);res.end();return;}
  if(pathname.startsWith('/api/')){report.unavailableAPIReads.push(pathname);res.writeHead(503,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({available:false,configured:false,error:'Local coupled acceptance has no cloud backend.'}));return;}
  let file;try{file=path.resolve(root,'dist','.'+decodeURIComponent(pathname==='/'?'/index.html':pathname));}catch{res.writeHead(400);res.end();return;}
  if(!file.startsWith(path.join(root,'dist')+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
  const bytes=fs.readFileSync(file),relative=path.relative(root,file),sha256=hash(bytes),prior=servedSources.get(relative);
  if(prior&&prior!==sha256)report.sourceChanges.push({path:relative,before:prior,after:sha256});
  servedSources.set(relative,sha256);res.writeHead(200,{'Content-Type':mime[path.extname(file)]??'application/octet-stream','Cache-Control':'no-store'});res.end(req.method==='HEAD'?undefined:bytes);
});

// Python standard library reads the actual downloaded bytes independently of
// the application's archive writer, CSV generator and CAD rendering routines.
const archiveInspection=String.raw`
import sys, json, zipfile, hashlib, csv, io, math
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
class CalculationBook(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.in_pre=False; self.parts=[]; self.records=[]; self.links=[]
    def handle_starttag(self,tag,attrs):
        if tag=='pre': self.in_pre=True; self.parts=[]
        if tag=='a': self.links.extend(value for key,value in attrs if key=='href')
    def handle_data(self,text):
        if self.in_pre: self.parts.append(text)
    def handle_endtag(self,tag):
        if tag=='pre' and self.in_pre:
            self.records.append(json.loads(''.join(self.parts)))
            self.in_pre=False
with zipfile.ZipFile(sys.argv[1]) as z:
    assert z.testzip() is None, 'ZIP CRC failure'
    names=z.namelist()
    assert len(names)==len(set(names)), 'Duplicate ZIP member'
    assert all(not n.startswith('/') and '..' not in n.split('/') for n in names), 'Unsafe ZIP path'
    def read_json(name): return json.loads(z.read(name))
    def digest(name): return hashlib.sha256(z.read(name)).hexdigest()
    manifest=read_json('manifest.json')
    assert len(manifest['files'])==len({f['name'] for f in manifest['files']}), 'Duplicate manifest path'
    assert set(names)=={f['name'] for f in manifest['files']}|{'manifest.json'}, 'Unlisted or absent ZIP member'
    for f in manifest['files']:
        raw=z.read(f['name'])
        assert len(raw)==f['bytes'] and hashlib.sha256(raw).hexdigest()==f['sha256'], f['name']
    baseline=read_json('project-baseline.json')
    index=read_json('delivery-index.json')
    execution=read_json('production-report.json')
    workspace=read_json('design-production.json')
    drawings=read_json('drawing-index.json')
    assert manifest['projectBaseline']['path']=='project-baseline.json'
    assert manifest['projectBaseline']['sha256']==digest('project-baseline.json')
    assert index['baselineFile']=='project-baseline.json' and index['baselineSHA256']==digest('project-baseline.json')
    assert baseline['production']['workspaceSHA256']==execution['workspaceSHA256']==manifest['workspaceSHA256']
    for field in ['project','model','production']: assert index[field]==baseline[field], field
    for f in index['files']:
        assert len(z.read(f['name']))==f['bytes'] and digest(f['name'])==f['sha256'], f['name']
    for item in [manifest,baseline,index,execution]:
        assert item['readyForConstruction'] is False and item['engineeringApproved'] is False
    assert baseline['regulatoryComplianceChecked'] is False and index['regulatoryComplianceChecked'] is False
    assert index['cad']['conversionPerformed'] is False
    csv_checks=[]; book_checks=[]; geometry_checks=[]
    by_task={t['id']:t for t in execution['tasks']}
    for task in index['tasks']:
        actual=by_task[task['id']]
        assert read_json(task['execution'])==actual, 'Execution file differs from report'
        folder=task['execution'].rsplit('/',1)[0]
        if actual['input'] is not None: assert read_json(folder+'/resolved-input.json')==actual['input']
        if actual['result'] is None:
            assert task['calculationBook'] is None
            assert not any(n.startswith(folder+'/tables/') for n in names)
            continue
        book=z.read(task['calculationBook']).decode('utf-8')
        assert task['inputSHA256'] in book, 'Calculation book omits actual input digest'
        parsed_book=CalculationBook(); parsed_book.feed(book)
        if actual['input'] in parsed_book.records and actual['result']['results'] in parsed_book.records:
            book_binding='complete-inline-input-and-output-verified'
        else:
            assert task['resultSHA256'] in book, 'Linked calculation book omits actual result digest'
            assert {'resolved-input.json','execution.json','tables-index.json'}<=set(parsed_book.links), 'Linked calculation book omits complete data'
            book_binding='complete-linked-data-and-result-digest-verified'
        tables=read_json(folder+'/tables-index.json')
        assert len(tables)==len(actual['result']['tables'])
        assert {t['id'] for t in tables}=={t['id'] for t in actual['result']['tables']}
        for entry in tables:
            table=next(t for t in actual['result']['tables'] if t['id']==entry['id'])
            rows=list(csv.reader(io.StringIO(z.read(folder+'/'+entry['file']).decode('utf-8-sig'))))
            columns=table['columns']
            assert rows[0]==[c['label']+(' / '+c['unit'] if c.get('unit') else '') for c in columns]
            assert len(rows)-1==entry['rowCount']==len(table['rows'])
            assert entry['columns']==columns
            for row, expected in zip(rows[1:],table['rows']):
                assert len(row)==len(columns)
                for cell,c in zip(row,columns):
                    value=expected.get(c['key'])
                    if isinstance(value,(dict,list)): assert json.loads(cell)==value
                    elif value is None: assert cell==''
                    elif isinstance(value,bool): assert cell==str(value).lower()
                    elif isinstance(value,(int,float)): assert math.isfinite(float(cell)) and float(cell)==value
                    else: assert cell==str(value)
            csv_checks.append({'taskId':task['id'],'id':entry['id'],'rows':entry['rowCount'],'sha256':digest(folder+'/'+entry['file'])})
        book_checks.append({'taskId':task['id'],'path':task['calculationBook'],'sha256':digest(task['calculationBook']),'inputDigestPresent':True,'outputBinding':book_binding})
        for drawing in task['drawings']:
            assert drawing['dxf'] in names and drawing['svg'] in names
            sheet=next(s for s in drawings if s['id']==drawing['id'])
            assert sheet['sourceInputSHA256']==task['inputSHA256'] and sheet['engineeringApproved'] is False
            xml=ET.fromstring(z.read(drawing['svg']))
            meta=json.loads(xml.find('{http://www.w3.org/2000/svg}metadata').text)
            assert meta['id']==sheet['id'] and meta['sourceInputSHA256']==task['inputSHA256']
            raw=z.read(drawing['dxf']).decode('ascii').splitlines()
            assert len(raw)%2==0 and raw[-2:]==['0','EOF']
            pairs=list(zip(raw[::2],raw[1::2])); entities=[]; current=None
            for code,value in pairs:
                if code.strip()=='0':
                    if current is not None: entities.append(current)
                    current={'type':value}
                elif current is not None: current[code.strip()]=value
            if current is not None: entities.append(current)
            if sheet['kind']!='measured-geometry': continue
            ref=next(r for r in sheet['sourceReferences'] if 'diagramId' in r)
            diagram=next(d for d in actual['result']['diagrams'] if d['id']==ref['diagramId'])
            assert diagram['kind']=='geometry' and diagram['units']=='m' and ref['sourceUnit']=='m'
            assert diagram['lines'] and not diagram.get('circles') and not diagram.get('dimensions')
            pts=[p for line in diagram['lines'] for p in [line['a'],line['b']]]
            lo=[min(p[i] for p in pts) for i in range(2)]; hi=[max(p[i] for p in pts) for i in range(2)]
            required=max((hi[0]-lo[0])*1000/360,(hi[1]-lo[1])*1000/165,1)
            scale=next(s for s in [1,2,5,10,20,25,50,75,100,150,200,250,500,1000,2000,5000,10000,50000,100000,500000,1000000] if s>=required)
            assert ref['scale']==scale and ref['sourceOrigin']==lo and ref['sourceLineCount']==len(diagram['lines'])
            factor=1000/scale; offset=[30+(360-(hi[0]-lo[0])*factor)/2,75+(165-(hi[1]-lo[1])*factor)/2]
            def point(p): return [(p[i]-lo[i])*factor+offset[i] for i in range(2)]
            expected=[point(line['a'])+point(line['b']) for line in diagram['lines']]
            actual_lines=[[float(e[k]) for k in ['10','20','11','21']] for e in entities if e['type']=='LINE' and e.get('8')=='TA_GEOMETRY']
            assert len(actual_lines)==len(expected), 'CAD geometry line count'
            for a,b in zip(actual_lines,expected): assert max(abs(x-y) for x,y in zip(a,b))<=1e-8, 'CAD world projection mismatch'
            svg_lines=[[float(e.attrib[k]) for k in ['x1','y1','x2','y2']] for e in xml.iter('{http://www.w3.org/2000/svg}line')]
            for a in expected:
                target=[a[0],297-a[1],a[2],297-a[3]]
                assert any(max(abs(x-y) for x,y in zip(line,target))<=1e-8 for line in svg_lines), 'SVG world projection mismatch'
            geometry_checks.append({'taskId':task['id'],'diagramId':diagram['id'],'lineCount':len(expected),'scale':scale,'dxf':drawing['dxf'],'svg':drawing['svg'],'sourceInputSHA256':task['inputSHA256']})
    print(json.dumps({'fileCount':len(names),'manifestFileCount':len(manifest['files']),'manifestSHA256':digest('manifest.json'),'baselineFileSHA256':digest('project-baseline.json'),
        'allManifestHashesVerified':True,'allIndexHashesVerified':True,'allExecutionAndInputFilesVerified':True,'csvChecks':csv_checks,'bookChecks':book_checks,'geometryChecks':geometry_checks,
        'baseline':baseline,'index':index,'execution':execution,'workspace':workspace,'drawings':drawings},ensure_ascii=False))
`;
const inspectArchive=file=>JSON.parse(execFileSync(process.env.CODEX_PRIMARY_RUNTIME_PYTHON||'python3',['-c',archiveInspection,file],{encoding:'utf8',maxBuffer:32*1024*1024}));
const packetFacts=(packet,file)=>({path:filePath(file),bytes:fs.statSync(file).size,zipSHA256:hash(fs.readFileSync(file)),fileCount:packet.fileCount,
  manifestSHA256:packet.manifestSHA256,baselineFileSHA256:packet.baselineFileSHA256,baseline:packet.baseline,
  allManifestHashesVerified:packet.allManifestHashesVerified,allIndexHashesVerified:packet.allIndexHashesVerified,allExecutionAndInputFilesVerified:packet.allExecutionAndInputFilesVerified,
  tasks:packet.index.tasks,csvChecks:packet.csvChecks,bookChecks:packet.bookChecks,geometryChecks:packet.geometryChecks,
  engineeringApproved:packet.index.engineeringApproved,readyForConstruction:packet.index.readyForConstruction,nativeDWGConversionPerformed:packet.index.cad.conversionPerformed});
const toolIds=['structure.plate-frame.coupled','structure.wall-plate-frame.coupled'];
const commonTables=['summary','input-records','frame-nodes','frame-members','frame-loads','plate-nodes','plate-elements','plate-frame-interfaces','execution','sources','sign-conventions'].map(id=>'coupled-'+id);

function checkSolvedPacket(packet,projectId,factors){
  assert.equal(packet.baseline.project.id,projectId);assert.equal(packet.baseline.model,null,'Independent analytical inputs must not become a fabricated BIM binding');
  assert.equal(objectHash(packet.workspace),packet.baseline.production.workspaceSHA256);
  assert.deepEqual(packet.execution.tasks.map(t=>t.toolId),toolIds);assert.deepEqual(packet.execution.tasks.map(t=>t.status),['calculated','calculated']);
  assert.equal(packet.execution.summary.calculatedCount,2);assert.equal(packet.execution.summary.professionalSignoff,false);
  assert.equal(packet.bookChecks.length,2);assert.equal(packet.geometryChecks.length,6);
  return packet.execution.tasks.map((task,i)=>{
    const wall=i===1,factor=factors[i],model=task.input.model,analysis=task.result.results.analysis;
    assert.deepEqual(task.result.results.model,model);assert.equal(task.result.results.modelSHA256,objectHash(model));
    assert.equal(task.inputSHA256,objectHash({toolId:task.toolId,input:task.input,basis:task.basis,parameterRecords:[],upstream:[],projectKey:null,objectIds:[],spaceIds:[]}));
    assert.equal(task.resultSHA256,objectHash({inputSHA256:task.inputSHA256,result:task.result}));
    assert.equal(model.frame.materials[0].E,30e9);assert.equal(model.frame.sections[0].A,.1);assert.equal(model.elevationM,3);
    assert.equal(model.plate.elements.length,1);assert.equal(model.plate.elements[0].pressurePa,1000*factor);
    const P=1000*factor,displacement=-P*3/(30e9*.1);
    const top=analysis.frameNodes.filter(n=>n.id.startsWith('T')),bases=analysis.frameNodes.filter(n=>n.id.startsWith('B'));
    assert.equal(top.length,4);assert.equal(bases.length,4);assert.equal(analysis.plateNodes.length,4);assert.equal(analysis.frameMembers.length,4);
    for(const node of top)near(node.displacement[2],displacement);
    for(const node of analysis.plateNodes){near(node.globalUzM,displacement);near(node.deflectionM,-displacement);}
    for(const member of analysis.frameMembers){near(member.localEndForces[0],P);near(member.localEndForces[6],-P);}
    for(const node of bases)near(node.reaction[2],P*(wall&&['B0','B1'].includes(node.id)?2:1));
    near(analysis.execution.frameEnergyJ,2*P*-displacement);assert.ok(Math.abs(analysis.execution.plateEnergyJ)<1e-12);
    for(const key of ['forceResidual','momentResidual','energyResidual','maxFreeBackwardError'])assert.ok(Number.isFinite(analysis.execution[key])&&analysis.execution[key]<1e-8,key);
    for(const link of analysis.connections)for(let j=0;j<3;j++)assert.ok(Math.abs(link.plateResidualInGlobalDofs[j]+link.frameResidualInGlobalDofs[j]+(link.wallResidualInGlobalDofs?.[j]??0))<1e-5,'Plate-frame interface residual');
    if(wall){
      assert.equal(model.wall.axis,'+X');assert.equal(model.wall.nu,0);assert.ok(analysis.wallElements.length>0);
      for(const element of analysis.wallElements)near(element.stress[1],-P/.1);
      near(analysis.execution.wallEnergyJ,P*-displacement);
    }
    const required=[...commonTables,...(wall?['coupled-wall-nodes','coupled-wall-elements','coupled-wall-frame-interfaces']:[])];
    for(const id of required){assert.ok(task.result.tables.some(t=>t.id===id),id);assert.ok(packet.csvChecks.some(t=>t.taskId===task.id&&t.id===id),id+' CSV');}
    for(const axes of [[0,1,'xy'],[0,2,'xz'],[1,2,'yz']]){
      const diagram=task.result.diagrams.find(d=>d.id==='coupled-geometry-'+axes[2]);assert.ok(diagram);
      for(const member of model.frame.members){
        const a=model.frame.nodes.find(n=>n.id===member.from).position,b=model.frame.nodes.find(n=>n.id===member.to).position;
        const projected=[axes.slice(0,2).map(k=>a[k]),axes.slice(0,2).map(k=>b[k])];
        if(Math.hypot(...projected[0].map((v,j)=>v-projected[1][j]))<1e-12)continue;
        assert.ok(diagram.lines.some(line=>canonical([line.a,line.b])===canonical(projected)||canonical([line.b,line.a])===canonical(projected)),'Actual member missing from '+diagram.id);
      }
    }
    return {taskId:task.id,toolId:task.toolId,factor,modelSHA256:task.result.results.modelSHA256,inputSHA256:task.inputSHA256,resultSHA256:task.resultSHA256,
      reference:'Four explicit columns EA/H with a uniform 2 m x 2 m plate load; wall case adds an explicit nu=0 vertical membrane and two equal top-node forces.',
      expected:{topDisplacementZM:displacement,columnAxialForceN:P,frameEnergyJ:2*P*-displacement,...(wall?{wallVerticalStressPa:-P/.1,wallEnergyJ:P*-displacement}:{})},
      actual:{topDisplacementsZM:top.map(n=>n.displacement[2]),baseReactionsZN:bases.map(n=>n.reaction[2]),frameEnergyJ:analysis.execution.frameEnergyJ,...(wall?{wallVerticalStressesPa:analysis.wallElements.map(e=>e.stress[1]),wallEnergyJ:analysis.execution.wallEnergyJ}:{})},
      execution:analysis.execution,analyticalRelativeTolerance:1e-6,equilibriumTolerance:1e-8};
  });
}
function doubleLoads(model){const next=structuredClone(model);for(const element of next.plate.elements)element.pressurePa*=2;for(const load of next.frame.loadCases[0].nodalLoads??[]){load.forces=load.forces.map(v=>2*v);load.moments=load.moments.map(v=>2*v);}for(const node of next.wall?.nodes??[])node.force=node.force.map(v=>2*v);return next;}

let browser,context,page;
try{
  fs.mkdirSync(path.dirname(output),{recursive:true});fs.mkdirSync(downloadDirectory,{recursive:true});
  report.sourceCommit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
  const entry=process.env.ARCHITECT_PLAYWRIGHT_ENTRY??process.env.NATIVE_PLAYWRIGHT_ENTRY;
  if(!entry)throw new Error('Set ARCHITECT_PLAYWRIGHT_ENTRY to the Playwright entry.');
  const {chromium}=await import(pathToFileURL(entry).href);
  const launch={headless:true,args:['--no-sandbox'],...(process.env.ARCHITECT_CHROMIUM_PATH?{executablePath:process.env.ARCHITECT_CHROMIUM_PATH}:{})};
  if(process.env.ARCHITECT_CHROMIUM_MODULE){const module=(await import(pathToFileURL(process.env.ARCHITECT_CHROMIUM_MODULE).href)).default;launch.executablePath=await module.executablePath();launch.args=module.args;}
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch(launch);report.browser=await browser.version();
  context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true,serviceWorkers:'block'});context.setDefaultTimeout(30000);context.setDefaultNavigationTimeout(30000);
  await context.route('**/*',route=>{const request=route.request(),url=new URL(request.url());if(url.origin===origin)return route.continue();report.blockedExternalRequests.push({method:request.method(),url:request.url()});return route.abort('blockedbyclient');});
  context.on('page',p=>{p.on('pageerror',error=>report.pageErrors.push(error.message));p.on('dialog',dialog=>dialog.accept());});
  page=await context.newPage();
  const download=async(selector,name)=>{const pending=page.waitForEvent('download');await page.locator(selector).click();const event=await pending,file=path.join(downloadDirectory,name);await event.saveAs(file);assert.equal(await event.failure(),null);report.downloads.push({name:event.suggestedFilename(),path:filePath(file),bytes:fs.statSync(file).size,sha256:hash(fs.readFileSync(file))});return file;};
  const run=async()=>{await page.locator('#production-run').click();await page.waitForFunction(()=>!document.getElementById('production-run').disabled&&!document.getElementById('production-report').disabled&&document.getElementById('production-state').textContent.includes('已执行'));};
  const states=()=>page.locator('[data-task-status]').allTextContents();
  const editor=taskId=>page.locator('[data-task-json="'+taskId+'"][data-task-field="input"]');
  const setInput=async(taskId,input)=>{const field=editor(taskId),details=field.locator('..');if(await details.getAttribute('open')===null)await details.locator('summary').click();await field.fill(JSON.stringify(input,null,2));await field.press('Tab');assert.equal(await page.locator('#production-error').isVisible(),false);};
  const assertInvalidated=async()=>{assert.equal(await page.locator('#production-export').isDisabled(),true);assert.equal(await page.locator('#production-report').isDisabled(),true);assert.deepEqual(await states(),['尚未运行','尚未运行']);assert.match(await page.locator('#production-results').textContent(),/尚无有效执行结果/);};

  await page.goto(origin+'/index.html',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.getElementById('platform-project-context')?.textContent.includes('尚未选择项目'));
  await page.locator('#platform-project-new').click();
  const projectName='公开合成耦合结构 · 浏览器阶段验收';await page.locator('#platform-project-name').fill(projectName);
  await Promise.all([page.waitForURL(url=>url.searchParams.has('platformProject')),page.locator('#platform-project-create button[type="submit"]').click()]);
  await page.waitForFunction(name=>document.getElementById('platform-overview-title')?.textContent===name,projectName);
  const projectId=new URL(page.url()).searchParams.get('platformProject');assert.ok(projectId);
  await Promise.all([page.waitForURL(url=>url.pathname==='/design-production.html'),page.locator('#project-shell [data-project-area="tasks"]').click()]);
  await page.waitForFunction(name=>document.getElementById('production-name')?.textContent===name,projectName);
  assert.equal(new URL(page.url()).searchParams.get('platformProject'),projectId);assert.equal(await page.locator('#platform-project-picker').inputValue(),projectId);
  assert.equal(await page.locator('#production-count').textContent(),'0 项');
  report.fixture={publicSynthetic:true,projectId,projectName,BIMBinding:null,inputFactory:'dist/core/structural/coupled-production-tools.js#createCoupledProductionExample',solverResultsInjected:false};
  check('The existing project shell creates a local project and carries its identity to an empty production workspace',report.fixture);
  await page.locator('#production-filter').selectOption('structure');
  for(const toolId of toolIds){assert.equal(await page.locator('[data-add-tool="'+toolId+'"]').count(),1);await page.locator('[data-add-tool="'+toolId+'"]').click();}
  assert.equal(await page.locator('#production-count').textContent(),'2 项');
  for(const taskId of ['task-1','task-2']){await page.locator('[data-basis-task="'+taskId+'"]').fill('公共合成解析验证；显式材料、荷载、约束及连接，不是实际工程条件');await setInput(taskId,{model:null});}
  check('Both registered coupled tools are selectable through the existing structural filter and editable task form',{toolIds,taskIds:['task-1','task-2']});

  await run();assert.deepEqual(await states(),['待补输入 / 上游阻断','待补输入 / 上游阻断']);
  const blockedFile=await download('#production-export','missing-model-stage.zip'),blocked=inspectArchive(blockedFile);
  assert.equal(blocked.baseline.project.id,projectId);assert.deepEqual(blocked.execution.tasks.map(t=>t.status),['blocked','blocked']);assert.equal(blocked.execution.summary.executedCount,0);
  assert.equal(blocked.bookChecks.length,0);assert.equal(blocked.csvChecks.length,0);assert.equal(blocked.geometryChecks.length,0);
  for(const task of blocked.execution.tasks){assert.equal(task.input.model,null);assert.equal(task.result,null);assert.match(task.error.message,/coupling|model|模型/i);}
  report.blockedDelivery=packetFacts(blocked,blockedFile);
  check('Missing analytical models remain blocked and the real partial stage ZIP contains diagnostics without calculation books or geometry',{executedCount:0,zipSHA256:report.blockedDelivery.zipSHA256});

  // Only public INPUT generation is invoked from a module. All solver execution
  // below is initiated by the visible production Run button.
  const fixtures=await page.evaluate(async()=>{const {createCoupledProductionExample}=await import('/core/structural/coupled-production-tools.js');return [createCoupledProductionExample(),createCoupledProductionExample({wall:true})];});
  for(let i=0;i<fixtures.length;i++)await setInput('task-'+(i+1),{model:fixtures[i]});
  await assertInvalidated();await run();assert.deepEqual(await states(),['已计算','已计算']);
  const solvedFile=await download('#production-export','coupled-solved-stage.zip'),solved=inspectArchive(solvedFile),solvedOracle=checkSolvedPacket(solved,projectId,[1,1]);
  report.solvedDelivery={...packetFacts(solved,solvedFile),oracle:solvedOracle};
  assert.match(await page.locator('#production-files').textContent(),new RegExp(report.solvedDelivery.zipSHA256));
  check('Both real browser solvers match independent signed axial-force, displacement, wall-stress and energy references',{oracle:solvedOracle});
  check('Downloaded same-project delivery contains every actual CSV, hash-bound calculation book and six independently inspected geometry projections',{csvTables:solved.csvChecks.length,calculationBooks:solved.bookChecks.length,geometryProjections:solved.geometryChecks.length,zipSHA256:report.solvedDelivery.zipSHA256});

  const doubled=doubleLoads(fixtures[0]);await setInput('task-1',{model:doubled});await assertInvalidated();
  check('Editing a real task input immediately revokes the preceding report, result badges and export permission',{changedTask:'task-1',unchangedTask:'task-2'});
  await run();const changedFile=await download('#production-export','coupled-double-load-stage.zip'),changed=inspectArchive(changedFile),changedOracle=checkSolvedPacket(changed,projectId,[2,1]);
  assert.notEqual(changed.execution.tasks[0].inputSHA256,solved.execution.tasks[0].inputSHA256);assert.notEqual(changed.execution.tasks[0].resultSHA256,solved.execution.tasks[0].resultSHA256);
  assert.equal(changed.execution.tasks[1].inputSHA256,solved.execution.tasks[1].inputSHA256);assert.notEqual(changed.baseline.production.workspaceSHA256,solved.baseline.production.workspaceSHA256);
  near(changed.execution.tasks[0].result.results.analysis.execution.frameEnergyJ,4*solved.execution.tasks[0].result.results.analysis.execution.frameEnergyJ);
  report.changedDelivery={...packetFacts(changed,changedFile),oracle:changedOracle};
  check('Actual recomputation doubles only the edited task response and quadruples its strain energy while retaining the other task input digest',{oracle:changedOracle});

  await page.locator('#production-save').click();await page.waitForFunction(()=>document.getElementById('production-save-state').textContent.includes('已保存到项目'));
  const saved=await page.evaluate(async projectId=>{const {openPlatformProjectLibrary}=await import('/core/platform-project.js'),library=await openPlatformProjectLibrary();try{return await library.getWorkspace(projectId,'production');}finally{library.close();}},projectId);
  assert.equal(saved.projectId,projectId);assert.equal(objectHash(saved.payload.workspace),changed.baseline.production.workspaceSHA256);assert.equal(Object.hasOwn(saved.payload,'report'),false);
  report.savedSnapshot={projectId:saved.projectId,revision:saved.revision,sha256:saved.sha256,workspaceSHA256:objectHash(saved.payload.workspace),retainsInputOnly:true};
  const invalid=structuredClone(fixtures[1]);invalid.connections[0].frameNodeId='MISSING-FRAME-NODE';
  await setInput('task-2',{model:invalid});await assertInvalidated();await run();
  assert.deepEqual(await states(),['已计算','待补输入 / 上游阻断']);
  report.invalidConnectionAttempt={status:'expected-rejection',taskStates:await states(),resultText:await page.locator('#production-results').textContent(),inputFile:filePath(await download('#production-json','rejected-connection-workspace.json')),reportFile:filePath(await download('#production-report','rejected-connection-report.html'))};
  assert.match(report.invalidConnectionAttempt.resultText,/MISSING-FRAME-NODE|连接|connection|frame/i);
  check('An invalid shared-node connection is actually rejected without suppressing the independent task; original input and report are retained',{taskStates:report.invalidConnectionAttempt.taskStates,inputFile:report.invalidConnectionAttempt.inputFile,reportFile:report.invalidConnectionAttempt.reportFile});

  await page.locator('#production-restore').click();await page.waitForFunction(()=>document.getElementById('production-save-state').textContent.includes('已恢复本项目生产输入'));
  await assertInvalidated();assert.deepEqual(JSON.parse(await editor('task-1').inputValue()),{model:doubled});assert.deepEqual(JSON.parse(await editor('task-2').inputValue()),{model:fixtures[1]});
  await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.getElementById('production-save-state')?.textContent.includes('已恢复本项目生产输入'));
  assert.equal(new URL(page.url()).searchParams.get('platformProject'),projectId);await assertInvalidated();
  assert.deepEqual(JSON.parse(await editor('task-1').inputValue()),{model:doubled});assert.deepEqual(JSON.parse(await editor('task-2').inputValue()),{model:fixtures[1]});
  check('Explicit recovery and a real page reload retain saved inputs and project identity while discarding all former pass states',report.savedSnapshot);
  await run();const restoredFile=await download('#production-export','coupled-restored-recomputed-stage.zip'),restored=inspectArchive(restoredFile),restoredOracle=checkSolvedPacket(restored,projectId,[2,1]);
  assert.equal(restored.baseline.production.workspaceSHA256,changed.baseline.production.workspaceSHA256);
  assert.deepEqual(restored.execution.tasks.map(t=>t.inputSHA256),changed.execution.tasks.map(t=>t.inputSHA256));
  report.restoredDelivery={...packetFacts(restored,restoredFile),oracle:restoredOracle};
  check('Restored inputs generate a fresh actual solver execution and a verifiable stage package on the same saved input baseline',{workspaceSHA256:restored.baseline.production.workspaceSHA256,zipSHA256:report.restoredDelivery.zipSHA256});

  const screenshot=stem+'-'+stamp+'-desktop.png';await page.screenshot({path:screenshot,fullPage:true});report.screenshots=[{path:filePath(screenshot),sha256:hash(fs.readFileSync(screenshot))}];
  assert.deepEqual(report.serverMutations,[]);assert.deepEqual(report.pageErrors,[]);assert.ok(report.blockedExternalRequests.every(request=>['GET','HEAD'].includes(request.method)));
  for(const [file,sha256] of servedSources){const after=hash(fs.readFileSync(path.join(root,file)));if(after!==sha256)report.sourceChanges.push({path:file,before:sha256,after});}
  assert.deepEqual(report.sourceChanges,[],'Served sources changed during acceptance; rerun exact sources');assert.equal(hash(fs.readFileSync(path.join(root,sourceScript))),scriptSHA256);
  check('The browser used unchanged source bytes, no server mutation and no uncaught browser exception',{servedFileCount:servedSources.size,unavailableAPIReads:[...new Set(report.unavailableAPIReads)]});
  report.status='passed';
}catch(error){
  report.status='failed';report.error={name:error.name,message:error.message,stack:error.stack};process.exitCode=1;
  if(page){
    report.failurePage=await page.evaluate(()=>({url:location.href,readyState:document.readyState,project:document.getElementById('platform-project-context')?.textContent,notice:document.getElementById('production-notice')?.textContent,error:document.getElementById('production-error')?.textContent,taskStates:[...document.querySelectorAll('[data-task-status]')].map(el=>el.textContent)})).catch(()=>null);
    const screenshot=stem+'-'+stamp+'-failure.png';fs.mkdirSync(path.dirname(screenshot),{recursive:true});await page.screenshot({path:screenshot,fullPage:true}).then(()=>{report.failureScreenshot=filePath(screenshot);}).catch(()=>{});
  }
}finally{
  report.finishedAt=new Date().toISOString();report.sourceHashes={[sourceScript]:scriptSHA256,...Object.fromEntries([...servedSources].sort(([a],[b])=>a.localeCompare(b)))};
  fs.mkdirSync(path.dirname(output),{recursive:true});
  if(fs.existsSync(output)){
    try{const previous=JSON.parse(fs.readFileSync(output,'utf8'));if(previous.status==='failed'){const previousStamp=String(previous.startedAt??'unknown').replace(/[^\w-]/g,'-'),retained=stem+'-'+previousStamp+'-failed.json';if(!fs.existsSync(retained))fs.copyFileSync(output,retained,fs.constants.COPYFILE_EXCL);}}catch{}
  }
  if(report.status==='failed'){report.retainedFailureReport=path.basename(stem+'-'+stamp+'-failed.json');fs.writeFileSync(stem+'-'+stamp+'-failed.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});}
  report.priorFailureReports=fs.readdirSync(path.dirname(output)).filter(name=>name.startsWith(path.basename(stem)+'-')&&name.endsWith('-failed.json'));
  fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
  await browser?.close();if(server.listening)await new Promise(resolve=>server.close(resolve));
  // Actual ZIPs and expected-rejection input/report files stay beside the report.
  console.log(JSON.stringify({status:report.status,checks:report.checks.length,output,downloads:downloadDirectory,error:report.error?.message}));
}
