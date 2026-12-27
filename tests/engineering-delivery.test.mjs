import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {createBimDemoProject,listBimObjects} from '../dist/core/bim-model.js';
import {buildingProjectKey} from '../dist/core/building-project.js';
import {createBimDrawingView} from '../dist/core/bim-drawings.js';
import {executeAgentTool,getAgentTool} from '../dist/core/agent-tool-catalog.js';
import {ENGINEERING_DISCIPLINES,createEngineeringWorkspace,normalizeEngineeringWorkspace,runEngineeringWorkspace,createEngineeringDelivery,createEngineeringDisciplineDrawings} from '../dist/core/engineering-delivery.js';

const time={createdAt:'2026-12-08T08:00:00.000Z'};
const fixture=name=>JSON.parse(fs.readFileSync(new URL('../examples/engineering/'+name+'.json',import.meta.url),'utf8'));
const frame=()=>{const m=fixture('frame3d-cantilever');for(const member of m.members)delete member.objectId;return m;};
const job=(id,toolId,input,extra={})=>({id,toolId,input,objectIds:[],spaceIds:[],...extra});
const check=(id,jobId,discipline,resultPath,unit,limit=1,extra={})=>({id,title:'合成测试限值 '+id,jobId,discipline,resultPath,operator:'lte',limit,unit,standard:{code:'SYNTHETIC-TEST',edition:'1',clause:'fixture-only',source:'仅验证软件数值比较；不是建筑规范条文。'},...extra});
const sha=value=>createHash('sha256').update(value).digest('hex');
const examples=()=>[
  job('frame','structure.frame3d.combinations',frame()),
  job('energy','energy.operational.calculate',fixture('energy-design')),
  job('compare','energy.operational.compare',{baseline:fixture('energy-baseline'),design:fixture('energy-design')}),
];
const workspace=(project=null)=>{const w=createEngineeringWorkspace({project});w.design.jobs=examples();return w;};

test('empty workspace reports all required scope missing and never approves an empty model',async()=>{
  const w=createEngineeringWorkspace(),r=await runEngineeringWorkspace(w,time);
  assert.equal(r.summary.jobCount,0);assert.equal(r.coverage.length,10);
  assert.equal(r.binding,'independent');assert.ok(r.coverage.every(d=>d.status==='missing'));
  assert.ok(r.coverage.flatMap(d=>d.deliverables).every(d=>d.status==='missing'));
  assert.equal(r.engineeringApproved,false);assert.equal(r.regulatoryComplianceChecked,false);assert.equal(r.summary.readyForConstruction,false);
  assert.ok(ENGINEERING_DISCIPLINES.some(d=>d.id==='interiors'));assert.ok(ENGINEERING_DISCIPLINES.some(d=>d.id==='plumbing'));
});

test('one workspace executes real 3D combinations and equal-service energy comparisons without claiming project coverage',async()=>{
  const w=workspace(createBimDemoProject()),before=structuredClone(w),r=await runEngineeringWorkspace(w,time);
  assert.deepEqual(w,before);assert.equal(r.summary.calculatedCount,3);
  assert.ok(r.jobs.every(j=>j.association.status==='independent'));
  assert.ok(r.coverage.every(d=>d.linkedJobIds.length===0));
  assert.equal(r.jobs[0].result.loadCases.length,2);assert.equal(r.jobs[0].result.combinations.length,2);
  assert.ok(Math.abs(r.jobs[0].result.combinations[0].nodes[1].displacement[2]-.007714368)<1e-14);
  assert.equal(r.jobs[1].result.results.totals.gridImportKWh,3.5);
  assert.equal(r.jobs[2].result.metrics.operationalKgCO2e.design,1.75);
  assert.equal(r.jobs[1].result.results.eui.annualKWhM2,null);
  assert.equal(r.summary.readyForConstruction,false);
});

test('model mutation preserves old binding and blocks old tasks and checks rather than silently rebinding',async()=>{
  const w=workspace(createBimDemoProject()),old=w.design.projectKey;
  w.design.numericChecks=[check('deflection','frame','structure',['loadCases','0','maxNodalDisplacement'],'m')];
  w.project.revision++;
  assert.equal(normalizeEngineeringWorkspace(w).design.projectKey,old);
  assert.notEqual(buildingProjectKey(w.project),old);
  const r=await runEngineeringWorkspace(w,time);assert.equal(r.binding,'stale');
  assert.equal(r.summary.staleCount,3);assert.ok(r.jobs.every(j=>j.result===null));assert.equal(r.checks[0].status,'blocked');
  w.design.projectKey=null;assert.equal((await runEngineeringWorkspace(w,time)).binding,'unbound');
});

test('changed loads change the input digest and numerical response',async()=>{
  const w=workspace(),a=await runEngineeringWorkspace(w,time);
  w.design.jobs[0].input.loadCases.find(c=>c.id==='P').nodalLoads[0].forces[2]*=2;
  const b=await runEngineeringWorkspace(w,time);
  assert.notEqual(a.workspaceSHA256,b.workspaceSHA256);assert.notEqual(a.jobs[0].inputSHA256,b.jobs[0].inputSHA256);
  assert.notEqual(a.jobs[0].result.loadCases[0].nodes[1].displacement[2],b.jobs[0].result.loadCases[0].nodes[1].displacement[2]);
});

test('real result paths have exact declared units; wrong units, disciplines, fake paths and annualization cannot pass',async()=>{
  const w=workspace();w.design.numericChecks=[
    check('u','frame','structure',['combinations','0','maxNodalDisplacement'],'m'),
    check('residual','frame','structure',['loadCases','0','residuals','relativeForce'],'1',1e-8),
    check('carbon','energy','energy',['results','totals','operationalKgCO2e'],'kgCO2e',2),
    check('demand','compare','energy',['metrics','electricDemandKWh','reductionFraction'],'1',.3),
    check('over','energy','energy',['results','totals','gridImportKWh'],'kWh',3),
    check('units','frame','structure',['combinations','0','maxNodalDisplacement'],'mm'),
    check('wrong-profession','frame','hvac',['combinations','0','maxNodalDisplacement'],'m'),
    check('echo','frame','structure',['input','nodes','0','position','0'],'m'),
    check('annual','energy','energy',['results','eui','annualKWhM2'],'kWh/(m²·a)'),
  ];
  const r=await runEngineeringWorkspace(w,time);
  assert.deepEqual(r.checks.map(c=>c.status),['pass','pass','pass','pass','fail','blocked','blocked','blocked','blocked']);
  assert.ok(r.checks.every(c=>c.standardApplicabilityVerified===false&&c.regulatoryComplianceChecked===false));
  assert.equal(r.summary.readyForConstruction,false);
});

test('bad jobs fail individually and never erase valid calculation results',async()=>{
  const w=workspace();w.design.jobs[0].input.nodes[0].restraints=[false,false,false,false,false,false];
  const r=await runEngineeringWorkspace(w,time);assert.equal(r.jobs[0].status,'failed');assert.equal(r.jobs[0].result,null);
  assert.equal(r.summary.calculatedCount,2);assert.equal(r.summary.failedCount,1);
  const packet=await createEngineeringDelivery(w,time);
  assert.ok(!packet.files.some(f=>f.name==='calculations/frame/calculation-book.html'));
  assert.ok(packet.files.some(f=>f.name==='calculations/energy/calculation-book.html'));
});

test('missing IDs, non-space references and unlisted member mapping are rejected without model-equivalence claims',async()=>{
  const p=createBimDemoProject(),w=createEngineeringWorkspace({project:p}),beam=listBimObjects(p).find(o=>o.category==='beam');
  const raw=frame();raw.members[0].objectId=beam.id;
  w.design.jobs=[job('missing','energy.operational.calculate',fixture('energy-design'),{objectIds:['missing']}),job('not-space','energy.operational.calculate',fixture('energy-design'),{spaceIds:[beam.id]}),job('unlisted','structure.frame3d.combinations',raw),job('listed','structure.frame3d.combinations',raw,{objectIds:[beam.id]})];
  const r=await runEngineeringWorkspace(w,time);assert.deepEqual(r.jobs.map(j=>j.status),['failed','failed','failed','calculated']);
  assert.equal(r.jobs[3].association.geometryEquivalenceVerified,false);
  const coverage=r.coverage.find(d=>d.id==='structure');assert.deepEqual(coverage.linkedJobIds,['listed']);
  assert.equal(coverage.deliverables.find(d=>d.id==='structure-static').status,'partial');
  assert.equal(coverage.deliverables.find(d=>d.id==='structure-members').status,'missing');
});

test('schema rejects injected approval, unsafe paths, accessors, sparse arrays and non-finite numbers',()=>{
  const base=workspace();
  for(const mutate of [w=>w.readyForConstruction=true,w=>w.design.jobs[0].status='calculated',w=>w.design.jobs[0].input.nodes[0].position[0]=Infinity,w=>{delete w.design.jobs[0].input.nodes[0].position[1];},w=>Object.defineProperty(w.design,'extra',{enumerable:true,get(){throw new Error('must not invoke');}})]){
    const w=structuredClone(base);mutate(w);assert.throws(()=>normalizeEngineeringWorkspace(w));
  }
  base.design.numericChecks=[check('unsafe','frame','structure',['constructor','x'],'m')];assert.throws(()=>normalizeEngineeringWorkspace(base),/路径/);
});

test('discipline projections retain risers on upper floors and exclude other professional geometry',()=>{
  const p=createBimDemoProject(),all=listBimObjects(p),riser=all.find(o=>o.name==='给水立管'),out=createEngineeringDisciplineDrawings(p,['plumbing']);
  assert.ok(riser);assert.equal(out.diagnostics.length,0);
  const upper=out.sheets.find(s=>s.levelId===p.levels[1].id);assert.ok(upper.objectIds.includes(riser.id));
  const allowed=new Set(all.filter(o=>o.discipline==='plumbing').map(o=>o.id));
  for(const s of out.sheets)assert.ok(s.objectIds.every(id=>allowed.has(id)));
  assert.match(out.files.find(f=>f.name===upper.dxf).content,new RegExp('objectId='+riser.id));
  assert.ok(!out.files.some(f=>f.name.endsWith('.svg')&&f.content.includes('data-layer="TA_DUCT"')));
  assert.throws(()=>createEngineeringDisciplineDrawings(p,['not-a-discipline']));
});

test('explicit weak-current classification does not also export the same object as strong-current geometry',()=>{
  const p=createBimDemoProject(),tray=p.bim.elements.find(o=>o.category==='cabletray');
  tray.properties.push({set:'TA_Engineering',name:'Discipline',type:'text',value:'intelligent',unit:''});
  const out=createEngineeringDisciplineDrawings(p,['intelligent','electrical']);
  assert.ok(out.sheets.some(s=>s.discipline==='intelligent'&&s.objectIds.includes(tray.id)));
  assert.ok(out.sheets.filter(s=>s.discipline==='electrical').every(s=>!s.objectIds.includes(tray.id)));
});

test('object selection is validated and only selected object labels and geometry are drawn',()=>{
  const p=createBimDemoProject(),one=listBimObjects(p).find(o=>o.category==='beam');
  const view=createBimDrawingView(p,{objectIds:[one.id],title:'专业 <script> 示例'});
  assert.deepEqual(view.objects,[one.id]);assert.equal(view.title,'专业 <script> 示例');
  assert.ok(view.primitives.every(e=>e.objectId===one.id||['grid','level'].includes(e.category)));
  for(const objectIds of [[],[one.id,one.id],['absent']])assert.throws(()=>createBimDrawingView(p,{objectIds}));
});

test('delivery regenerates all artifacts, records exact content hashes and contains real IFC/DXF and recalculated books',async()=>{
  const w=workspace(createBimDemoProject()),before=structuredClone(w),packet=await createEngineeringDelivery(w,time);
  assert.deepEqual(w,before);assert.equal(packet.bytes[0],0x50);assert.equal(packet.bytes[1],0x4b);assert.equal(sha(packet.bytes),packet.zipSHA256);
  assert.equal(new Set(packet.files.map(f=>f.name)).size,packet.files.length);
  for(const row of packet.manifest.files){const f=packet.files.find(f=>f.name===row.name);assert.ok(f);assert.equal(Buffer.byteLength(f.content),row.bytes);assert.equal(sha(f.content),row.sha256);}
  assert.ok(packet.files.some(f=>f.name.endsWith('.ifc')&&f.content.includes('IFCBEAM(')));
  assert.ok(packet.files.some(f=>f.name.endsWith('.dxf')&&f.content.includes('SECTION')&&f.content.includes('TA_BIM')));
  assert.equal(packet.files.filter(f=>f.name.endsWith('/calculation-book.html')).length,3);
  assert.ok(packet.files.some(f=>f.name==='calculations/frame/calculation-book.html'&&f.content.includes('应变能')));
  assert.equal(packet.manifest.readyForConstruction,false);assert.equal(packet.manifest.engineeringApproved,false);
  assert.ok(packet.files.every(f=>!f.name.endsWith('.dwg')));
});

test('special job IDs produce portable collision-free paths, and report text is escaped',async()=>{
  const w=workspace();w.name='<script>unsafe()</script>';w.design.jobs=[{...w.design.jobs[0],id:'FRAME:A'}];
  const packet=await createEngineeringDelivery(w,time);
  assert.ok(packet.files.every(f=>/^[A-Za-z0-9_./-]+$/.test(f.name)&&!f.name.includes('..')));
  assert.doesNotMatch(packet.report.html,/<script>unsafe/);assert.match(packet.report.html,/&lt;script&gt;/);
});

test('agent tools dispatch real calculators, workspace execution and delivery without a fake executor',async()=>{
  const w=workspace();
  for(const id of ['structure.frame3d.solve','structure.frame3d.combinations','structure.frame3d.report','energy.operational.calculate','energy.operational.compare','energy.operational.report','engineering.workspace.create','engineering.workspace.run','engineering.delivery.prepare'])assert.equal(getAgentTool(id).availability,'builtin');
  const result=await executeAgentTool('engineering.workspace.run',{workspace:w,options:time});assert.equal(result.summary.calculatedCount,3);
  const packet=await executeAgentTool('engineering.delivery.prepare',{workspace:w,options:time});assert.ok(packet.zipByteLength>1000);assert.ok(packet.files.some(f=>f.name==='manifest.json'));assert.equal(packet.manifest.engineeringApproved,false);
});

test('browser ZIP export rejects case collisions and reserved workstation paths before publishing bytes',async()=>{
  const w=workspace(),input=w.design.jobs[0];
  w.design.jobs=[{...input,id:'Case'},{...input,id:'case'}];
  await assert.rejects(createEngineeringDelivery(w,time),/不区分大小写/);
  w.design.jobs=[{...input,id:'CON'}];
  await assert.rejects(createEngineeringDelivery(w,time),/安全解压/);
});

// Exercise both real producers with a bounded, public synthetic BIM. Verify the
// bytes in the ZIP, not just the manifest returned by the producer.
test('large construction and engineering deliveries use the design archive budget, not the BCF budget',async()=>{
  const {createConstructionPackage}=await import('../dist/core/construction-workflow.js');
  const {BIM_EXCHANGE_MAX_BYTES,createBCFArchive,readBCFArchive}=await import('../dist/core/bim-exchange.js');
  const p=createBimDemoProject({id:'PUBLIC-LARGE-ARCHIVE'});
  for(const e of p.bim.elements)for(let i=0;i<38;i++)e.properties.push({set:'TA_PublicArchiveStress',name:`record-${i}`,type:'text',value:`synthetic:${e.id}:${i}:`+'x'.repeat(3700),unit:''});
  const verify=async packet=>{
    const b=Buffer.from(packet.bytes.buffer,packet.bytes.byteOffset,packet.bytes.byteLength),end=b.length-22;
    assert.ok(b.length>BIM_EXCHANGE_MAX_BYTES&&b.length<=128*1024*1024);
    assert.equal(sha(b),packet.zipSHA256);assert.equal(packet.manifest.readyForConstruction,false);assert.equal(packet.manifest.engineeringApproved,false);
    assert.equal(b.readUInt32LE(end),0x06054b50);
    const count=b.readUInt16LE(end+10),start=b.readUInt32LE(end+16);let at=start;
    assert.equal(count,packet.files.length);assert.equal(start+b.readUInt32LE(end+12),end);
    const found=new Map();
    for(let i=0;i<count;i++){
      assert.equal(b.readUInt32LE(at),0x02014b50);assert.equal(b.readUInt16LE(at+10),0);
      const size=b.readUInt32LE(at+24),nl=b.readUInt16LE(at+28),el=b.readUInt16LE(at+30),cl=b.readUInt16LE(at+32),offset=b.readUInt32LE(at+42),name=b.toString('utf8',at+46,at+46+nl);
      assert.ok(!found.has(name));assert.equal(b.readUInt32LE(offset),0x04034b50);assert.equal(b.readUInt32LE(offset+22),size);
      const localName=b.readUInt16LE(offset+26),body=offset+30+localName+b.readUInt16LE(offset+28);
      assert.equal(b.toString('utf8',offset+30,offset+30+localName),name);assert.ok(body+size<=start);
      found.set(name,b.subarray(body,body+size));at+=46+nl+el+cl;
    }
    assert.equal(at,end);
    assert.deepEqual(JSON.parse(found.get('manifest.json').toString('utf8')),packet.manifest);
    for(const row of packet.manifest.files){const bytes=found.get(row.name);assert.ok(bytes,row.name);assert.equal(bytes.length,row.sizeBytes??row.bytes,row.name);assert.equal(sha(bytes),row.sha256,row.name);}
    await assert.rejects(()=>readBCFArchive(packet.bytes),/BCF ZIP 大小无效/);
  };
  await verify(await createConstructionPackage(p,{},time));
  await verify(await createEngineeringDelivery(createEngineeringWorkspace({project:p}),time));
  assert.throws(()=>createBCFArchive([{name:'oversize.txt',content:new Uint8Array(BIM_EXCHANGE_MAX_BYTES+1)}]),/BCF 内容超过 32 MiB/);
});

// Reuse the native IFC edit/reissue reproducer as a required root regression, not an optional evidence script.
test('native opening revision reissue preserves independent tasks and rejects wrong delivery bytes',async()=>{
  const {execFileSync}=await import('node:child_process');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {fileURLToPath}=await import('node:url');
  const {receiveStageDelivery}=await import('../dist/core/project-delivery/stage-receipt.js');
  const {reviewProductionDelivery,compareDeliveryReviews}=await import('../dist/core/project/delivery-review.js');
  const {createProductionDelivery,normalizeDesignProduction}=await import('../dist/core/design-production.js');
  const {hashJSON}=await import('../dist/core/production-data.js');
  const {readStageDeliveryMembers}=await import('../dist/core/project-intake-archive.js');
  const dir=fs.mkdtempSync(join(tmpdir(),'opening-reissue-'));
  const script=fileURLToPath(new URL('../scripts/project-acceptance/replay-sloped-maintenance-stage.mjs',import.meta.url));
  const assets=fileURLToPath(new URL('../dist',import.meta.url));
  const args=[script,assets,'edit',dir];
  const modelPrefix='bim-and-coordination/model-and-coordination/';
  const decode=new TextDecoder();
  try{
    execFileSync(process.execPath,args,{encoding:'utf8',timeout:120000,maxBuffer:4*1024*1024});
    const read=async(name,revision)=>{
      const bytes=fs.readFileSync(join(dir,name+'-'+revision+'.zip'));
      const digest=sha(bytes), receipt=await receiveStageDelivery(bytes,{expectedSHA256:digest});
      const files=await readStageDeliveryMembers(bytes);
      const json=path=>JSON.parse(decode.decode(files.get(path)));
      assert.equal(receipt.verification,'matched-issued-archive');
      assert.equal(receipt.engineeringApproved,false);
      assert.equal(receipt.professionalReceipt,false);
      assert.equal(receipt.readyForConstruction,false);
      return {bytes,digest,receipt,files,quantities:json(modelPrefix+'quantities.json'),report:json('production-report.json')};
    };
    for(const name of ['office','storage']){
      const before=await read(name,'before'),after=await read(name,'after');
      assert.equal(after.receipt.project.id,before.receipt.project.id);
      assert.equal(after.receipt.model.documentId,before.receipt.model.documentId);
      assert.equal(after.receipt.model.modelRevision,before.receipt.model.modelRevision+1);
      assert.notEqual(after.receipt.model.sha256,before.receipt.model.sha256);
      assert.notEqual(after.receipt.baselineSHA256,before.receipt.baselineSHA256);
      const priorReview=await reviewProductionDelivery(before.bytes),currentReview=await reviewProductionDelivery(after.bytes);
      const comparison=compareDeliveryReviews(priorReview,currentReview),cost=comparison.finishCostChanges[0];
      assert.equal(comparison.finishCostChanges.length,1);
      assert.equal(cost.taskId,'maint');assert.equal(cost.comparable,true);assert.equal(cost.after.currency,'CNY');
      assert.ok(Math.abs(cost.knownSubtotalDelta+7.6)<1e-8);
      assert.equal(cost.coordinatedTotalDelta,null);assert.equal(cost.wholeProjectBudgetDelta,null);
      assert.equal(cost.engineeringApproved,false);assert.ok(Object.isFrozen(cost.after));assert.deepEqual(cost.reasons,[]);
      assert.throws(()=>compareDeliveryReviews(currentReview,priorReview),/顺序/);
      const partialWorkspace=normalizeDesignProduction(JSON.parse(decode.decode(after.files.get('design-production.json'))));
      partialWorkspace.tasks.find(t=>t.id==='maint').input.finishOptions.pairs[0].rooms[0].floor.rate=null;
      const baseline=JSON.parse(decode.decode(after.files.get('project-baseline.json')));
      baseline.production.revision++;baseline.production.workspaceSHA256=await hashJSON(normalizeDesignProduction(partialWorkspace));
      baseline.production.sha256=await hashJSON({test:'missing-rate',workspace:partialWorkspace});
      const partial=await createProductionDelivery(partialWorkspace,{createdAt:'2026-12-27T00:01:00Z',projectBaseline:baseline});
      const partialReview=await reviewProductionDelivery(partial.bytes),changedCost=compareDeliveryReviews(currentReview,partialReview).finishCostChanges[0];
      assert.equal(changedCost.comparable,false);assert.equal(changedCost.knownSubtotalDelta,null);
      assert.deepEqual(changedCost.reasons,['different-conditions']);
      assert.equal(changedCost.coordinatedTotalDelta,null);assert.equal(changedCost.after.coordinatedTotal,null);
      assert.ok(changedCost.after.knownSubtotal<changedCost.before.knownSubtotal);
      // Issue two actual, internally valid packages with ambiguous model ancestry.
      const {normalizeBuildingProject}=await import('../dist/core/building-project.js');
      const originalWorkspace=()=>normalizeDesignProduction(JSON.parse(decode.decode(after.files.get('design-production.json'))));
      const originalBaseline=()=>JSON.parse(decode.decode(after.files.get('project-baseline.json')));
      const issueVariant=async(workspace,base,tag)=>{
        base.production.revision++;base.production.workspaceSHA256=await hashJSON(normalizeDesignProduction(workspace));
        base.production.sha256=await hashJSON({test:tag,workspace});
        const issued=await createProductionDelivery(workspace,{createdAt:'2026-12-27T00:02:00Z',projectBaseline:base});
        return reviewProductionDelivery(issued.bytes);
      };
      const otherDocument=originalBaseline();otherDocument.model.documentId+='-other';
      const otherReview=await issueVariant(originalWorkspace(),otherDocument,'different-document');
      const differentDocument=compareDeliveryReviews(currentReview,otherReview).finishCostChanges[0];
      assert.deepEqual(differentDocument.reasons,['different-model-document']);assert.equal(differentDocument.knownSubtotalDelta,null);
      const conflicting=originalWorkspace(),conflictBase=originalBaseline();
      conflicting.project.revision=priorReview.tasks.find(t=>t.id==='maint').finishCost.modelRevision;
      conflicting.project=normalizeBuildingProject(conflicting.project);
      const conflictDigest=await hashJSON(conflicting.project),conflictTask=conflicting.tasks.find(t=>t.id==='maint');
      conflictTask.projectKey=buildingProjectKey(conflicting.project);
      const pins=conflictTask.input.finishOptions;pins.expectedProjectSHA256=conflictDigest;pins.expectedRevision=conflicting.project.revision;
      for(const pair of pins.pairs)for(const room of pair.rooms){room.expectedProjectSHA256=conflictDigest;room.expectedRevision=conflicting.project.revision;}
      conflictBase.model.modelRevision=conflicting.project.revision;conflictBase.model.sha256=sha(JSON.stringify(conflicting.project));
      conflictBase.model.projectKey=buildingProjectKey(conflicting.project);
      const conflictReview=await issueVariant(conflicting,conflictBase,'conflicting-model-revision');
      const conflictCost=compareDeliveryReviews(priorReview,conflictReview).finishCostChanges[0];
      assert.deepEqual(conflictCost.reasons,['conflicting-model-revision']);assert.equal(conflictCost.knownSubtotalDelta,null);
      assert.equal(conflictCost.coordinatedTotalDelta,null);
      const reversedModel=compareDeliveryReviews(currentReview,conflictReview).finishCostChanges[0];
      assert.deepEqual(reversedModel.reasons,['reversed-model-revision']);assert.equal(reversedModel.knownSubtotalDelta,null);

      // One exterior opening, same native production task and review contract.
      const {applyAuthoringCommands}=await import('../dist/core/bim-authoring-commands.js');
      const {importBIMIFC}=await import('../dist/core/bim-exchange.js');
      const {mixedMaintenanceRefs}=await import('../dist/core/project-tasks/mixed-maintenance-production.js');
      const windowWorkspace=originalWorkspace(),windowBase=originalBaseline();
      const opening={...windowWorkspace.project.bim.authoring.openings.find(o=>o.id==='DOOR'),id:'WIN',name:'Exterior window',wallId:'WN0',kind:'window',offset:1,width:name==='office'?1:1.4,height:name==='office'?1.2:1.5,sill:.8};
      const delta=name==='office'?.3:.4,source='explicit synthetic window reveal';
      windowWorkspace.project=applyAuthoringCommands(windowWorkspace.project,[{op:'add',collection:'openings',value:opening}],{expectedRevision:windowWorkspace.project.revision});
      const windowTask=windowWorkspace.tasks.find(t=>t.id==='maint');
      const hosts=windowTask.input.finishOptions.pairs.flatMap(p=>p.rooms).flatMap(r=>r.selections).filter(s=>s.wallId===opening.wallId);
      assert.equal(hosts.length,1);
      hosts[0].revealDetails=[{openingId:opening.id,depthM:{start:.1,end:.1,head:.1,sill:.1},source}];
      const {createProductionTask}=await import('../dist/core/design-production.js');
      const schedule=createProductionTask('architecture.schedules',{taskId:'window-schedule',project:windowWorkspace.project});
      schedule.input={basis:{source},units:'m',project:null,roomData:[],openingData:[]};
      schedule.spaceIds=['R0','R1'];schedule.objectIds=windowWorkspace.project.bim.authoring.openings.map(o=>o.id);
      windowWorkspace.tasks.push(schedule);
      const thermalBasis={source:'explicit synthetic summer design point; not project approval',confirmed:true};
      const mechanicalRooms=[['R0',['S0','WN0','W']],['R1',['S1','WN1','E']]].map(([spaceId,exteriorWallIds])=>({spaceId,exteriorWallIds,geometry:{...thermalBasis},
        envelope:{...thermalBasis,components:[...exteriorWallIds.map(objectId=>({objectId,uWM2K:.5,reverse:false})),...(spaceId==='R0'?[{objectId:opening.id,uWM2K:2,azimuthDeg:0,shgc:.4,irradianceWM2:350}]:[])]},
        design:{...thermalBasis,temperatureC:25,relativeHumidity:.55,minimumSupplyM3S:.03,outdoorM3SPerPerson:.004,outdoorM3SPerM2:.0002},
        use:{...thermalBasis,purpose:'synthetic '+name,occupants:6,sensibleWPerPerson:75,otherSensibleW:150,moistureKgSPerPerson:.00001,otherMoistureKgS:.00002}}));
      const roomRequest=async()=>({expectedWorkspaceSHA256:await hashJSON(normalizeDesignProduction(windowWorkspace)),scheduleTaskId:schedule.id,
        mechanical:{expectedProjectSHA256:await hashJSON(windowWorkspace.project),sourceRevision:'explicit synthetic conditions',
          condition:{...thermalBasis,conditionId:'summer',period:'12:00-13:00 local',outdoorC:35,supply:{temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:thermalBasis.source,relativeHumidity:thermalBasis.source,pressurePa:thermalBasis.source}}},rooms:structuredClone(mechanicalRooms)}});
      const bindWindow=async()=>{
        const model=windowWorkspace.project,digest=await hashJSON(model);
        windowTask.projectKey=buildingProjectKey(model);schedule.projectKey=buildingProjectKey(model);
        const pins=windowTask.input.finishOptions;pins.expectedProjectSHA256=digest;pins.expectedRevision=model.revision;
        for(const pair of pins.pairs)for(const room of pair.rooms){room.expectedProjectSHA256=digest;room.expectedRevision=model.revision;}
        Object.assign(windowTask,mixedMaintenanceRefs(windowTask.input));
        windowBase.model.revision++;windowBase.model.modelRevision=model.revision;
        windowBase.model.sha256=sha(JSON.stringify(model));windowBase.model.projectKey=buildingProjectKey(model);
        windowBase.production.revision++;windowBase.production.workspaceSHA256=await hashJSON(normalizeDesignProduction(windowWorkspace));
        windowBase.production.sha256=await hashJSON({test:'window-stage',workspace:windowWorkspace});
      };
      const issueWindow=async()=>{
        const d=await createProductionDelivery(windowWorkspace,{createdAt:'2026-12-27T00:03:00Z',projectBaseline:windowBase,roomCoordination:await roomRequest()});
        const received=await reviewProductionDelivery(d.bytes),members=await readStageDeliveryMembers(d.bytes);
        assert.equal(received.readyForConstruction,false);
        const native=importBIMIFC(decode.decode(members.get(modelPrefix+'model.ifc')));
        assert.equal(native.validation.status,'passed');assert.equal(await hashJSON(native.project),await hashJSON(windowWorkspace.project));
        return {d,received,members,mechanical:JSON.parse(decode.decode(members.get('room-coordination/mechanical.json'))),quantities:JSON.parse(decode.decode(members.get(modelPrefix+'quantities.json')))};
      };
      await bindWindow();const oldRequest=await roomRequest(),windowBefore=await issueWindow(),oldWindowSHA=sha(windowBefore.d.bytes),oldProjectSHA=await hashJSON(windowWorkspace.project);
      const previousModel=windowWorkspace.project,oldRevision=previousModel.revision;
      windowWorkspace.project=applyAuthoringCommands(previousModel,[{op:'update',collection:'openings',id:opening.id,changes:{width:opening.width+delta}}],{expectedRevision:oldRevision});
      assert.equal(await hashJSON(previousModel),oldProjectSHA);
      await assert.rejects(createProductionDelivery(windowWorkspace,{createdAt:'2026-12-27T00:03:00Z',projectBaseline:windowBase}));
      await bindWindow();const windowAfter=await issueWindow();
      await assert.rejects(createProductionDelivery(windowWorkspace,{createdAt:'2026-12-27T00:03:00Z',projectBaseline:windowBase,roomCoordination:oldRequest}),/stale workspace/);
      const oldModelRequest=await roomRequest();oldModelRequest.mechanical.expectedProjectSHA256=oldRequest.mechanical.expectedProjectSHA256;
      await assert.rejects(createProductionDelivery(windowWorkspace,{createdAt:'2026-12-27T00:03:00Z',projectBaseline:windowBase,roomCoordination:oldModelRequest}),/stale project digest/);
      const room=(d,id)=>d.mechanical.rooms.find(r=>r.spaceId===id);
      const thermalDelta=room(windowAfter,'R0').sensibleW-room(windowBefore,'R0').sensibleW;
      assert.ok(Math.abs(thermalDelta-opening.height*delta*((2-.5)*(35-25)+.4*350))<1e-7);
      assert.equal(room(windowAfter,'R1').dependencySHA256,room(windowBefore,'R1').dependencySHA256);
      assert.equal(room(windowAfter,'R1').sensibleW,room(windowBefore,'R1').sensibleW);
      assert.equal(windowAfter.d.roomCoordination.rooms.find(r=>r.spaceId==='R0').apertures.find(a=>a.openingId===opening.id).widthM,opening.width+delta);
      assert.equal(windowAfter.mechanical.association.projectSHA256,await hashJSON(windowWorkspace.project));
      assert.equal(windowAfter.d.roomCoordination.wholeBuildingVerified,false);
      assert.equal(windowAfter.d.roomCoordination.engineeringApproved,false);
      const missingU=await roomRequest();missingU.mechanical.rooms[0].envelope.components.find(c=>c.objectId===opening.id).uWM2K=null;
      const partialThermal=await createProductionDelivery(windowWorkspace,{createdAt:'2026-12-27T00:03:00Z',projectBaseline:windowBase,roomCoordination:missingU});
      assert.equal(partialThermal.roomCoordination.rooms.find(r=>r.spaceId==='R0').sensibleW,null);
      assert.equal(partialThermal.roomCoordination.rooms.find(r=>r.spaceId==='R1').sensibleW,room(windowAfter,'R1').sensibleW);
      assert.equal(partialThermal.report.tasks.find(t=>t.id==='independent').resultSHA256,windowAfter.d.report.tasks.find(t=>t.id==='independent').resultSHA256);
      console.log(JSON.stringify({fixture:name,thermalDeltaW:thermalDelta,independentRoomW:room(windowAfter,'R1').sensibleW,missingUIsolated:true,structuralReviewStage:windowAfter.d.roomCoordination.structuralStage}));
      // Verify actual native receipts rather than trusting a rehashed supplement.
      const stage=await receiveStageDelivery(windowAfter.d.bytes);
      assert.equal(stage.roomCoordination.reconstructed,true);
      assert.equal(stage.roomCoordination.sourceIntakeVerified,false);
      assert.equal(stage.roomCoordination.liveWorkspaceVerified,false);
      assert.deepEqual(stage.roomCoordination.rooms,windowAfter.d.roomCoordination.rooms);
      assert.deepEqual(windowAfter.received.roomCoordination,stage.roomCoordination);
      assert.equal(Object.isFrozen(windowAfter.received.roomCoordination.rooms[0]),true);
      assert.equal(windowAfter.received.roomCoordination.engineeringApproved,false);
      assert.equal(compareDeliveryReviews(windowBefore.received,windowAfter.received).roomCoordinationChange,'changed');
      assert.equal(compareDeliveryReviews(windowAfter.received,windowAfter.received).roomCoordinationChange,'unchanged');
      assert.equal(priorReview.roomCoordination,undefined);
      assert.equal(compareDeliveryReviews(priorReview,windowAfter.received).roomCoordinationChange,'receipt-only-after');
      const partialReceipt=await receiveStageDelivery(partialThermal.bytes);
      assert.equal(partialReceipt.roomCoordination.rooms.find(r=>r.spaceId==='R0').sensibleW,null);
      const partialRoomReview=await reviewProductionDelivery(partialThermal.bytes);
      assert.deepEqual(partialRoomReview.roomCoordination,partialReceipt.roomCoordination);
      assert.equal(partialRoomReview.roomCoordination.rooms.find(r=>r.spaceId==='R0').sensibleW,null);
      assert.equal(compareDeliveryReviews(windowAfter.received,partialRoomReview).roomCoordinationChange,'changed');
      const roomDiff=compareDeliveryReviews(windowBefore.received,windowAfter.received).roomEvidenceComparison;
      assert.equal(roomDiff.comparable,true);
      assert.equal(roomDiff.engineeringApproved,false);
      const affected=roomDiff.rooms.find(r=>r.spaceId==='R0'), independent=roomDiff.rooms.find(r=>r.spaceId==='R1');
      assert.equal(affected.change,'changed');
      assert.ok(affected.changedFields.includes('apertures'));
      assert.ok(affected.changedFields.includes('sensibleW'));
      assert.equal(independent.change,'unchanged');
      assert.deepEqual(independent.before,independent.after);
      const partialDiff=compareDeliveryReviews(windowAfter.received,partialRoomReview).roomEvidenceComparison;
      assert.equal(partialDiff.comparable,true);
      assert.equal(partialDiff.rooms.find(r=>r.spaceId==='R0').after.sensibleW,null);
      assert.equal(partialDiff.rooms.find(r=>r.spaceId==='R1').change,'unchanged');
      const pending=partialDiff.rooms.find(r=>r.spaceId==='R0');
      assert.ok(pending.changedFields.includes('mechanicalIssues'));
      assert.ok(pending.afterIssues.some(i=>i.objectId===opening.id&&i.field==='uWM2K'&&i.owner==='envelope designer'&&i.code==='missing'));
      assert.ok(!pending.beforeIssues.some(i=>i.objectId===opening.id&&i.field==='uWM2K'));
      assert.deepEqual(partialDiff.rooms.find(r=>r.spaceId==='R1').beforeIssues,partialDiff.rooms.find(r=>r.spaceId==='R1').afterIssues);
      assert.ok(Object.isFrozen(partialRoomReview.roomActionItems[0].issues));
      const {roomActionLocator}=await import('../dist/core/project/delivery-review.js');
      const {verifyMaintenanceLocator,locatorFragment,readLocatorFragment}=await import('../dist/core/project/maintenance-locator.js');
      const issue=pending.afterIssues.find(i=>i.objectId===opening.id&&i.field==='uWM2K');
      const levelId=pending.levelId,context={projectId:partialRoomReview.projectId,buildingDocumentId:partialRoomReview.modelDocumentId};
      const record={id:partialRoomReview.modelDocumentId,revision:partialRoomReview.modelRevision,sha256:partialRoomReview.modelSHA256,project:windowWorkspace.project};
      const pin=roomActionLocator(partialRoomReview,levelId,'R0',issue);
      assert.deepEqual(readLocatorFragment(locatorFragment(pin)),pin);
      assert.equal(await verifyMaintenanceLocator(pin,context,record),opening.id);
      const roomIssue=pending.afterIssues.find(i=>i.objectId==='R0');
      assert.equal(await verifyMaintenanceLocator(roomActionLocator(partialRoomReview,levelId,'R0',roomIssue),context,record),'R0');
      assert.throws(()=>roomActionLocator(structuredClone(partialRoomReview),levelId,'R0',issue),/凭据/);
      assert.throws(()=>roomActionLocator(windowAfter.received,levelId,'R0',issue),/凭据/);
      assert.throws(()=>roomActionLocator(partialRoomReview,levelId,'R1',issue),/凭据/);
      assert.throws(()=>roomActionLocator(partialRoomReview,levelId,'R0',{...issue,field:'invented'}),/凭据/);
      await assert.rejects(verifyMaintenanceLocator(pin,{...context,projectId:'foreign'},record),/不一致/);
      await assert.rejects(verifyMaintenanceLocator(pin,context,{...record,revision:record.revision+1}),/不一致/);
      await assert.rejects(verifyMaintenanceLocator(pin,context,{...record,project:previousModel}),/不一致/);
      await assert.rejects(verifyMaintenanceLocator({...pin,levelId:'unknown'},context,record),/不一致/);
      await assert.rejects(verifyMaintenanceLocator({...pin,objectId:'unknown'},context,record),/不一致/);
      console.log(JSON.stringify({fixture:name,located:[opening.id,'R0'],locatorNegatives:9}));
      // The same workbench file reader now accepts an explicit corrected condition file.
      const {readRoomCoordinationExportRequest,fillRoomEnvelopeU}=await import('../dist/design-production-ui.js');
      const state={canExport:true,workspace:windowWorkspace,report:windowAfter.d.report};
      const partialMembers=await readStageDeliveryMembers(partialThermal.bytes);
      const pendingRequest=JSON.parse(decode.decode(partialMembers.get('room-coordination/request.json')));
      const originalRequestSHA=await hashJSON(pendingRequest),fill={spaceId:'R0',objectId:opening.id,value:2,source:'independent synthetic U evidence',confirmed:true};
      const corrected=fillRoomEnvelopeU(pendingRequest,fill);
      assert.equal(await hashJSON(pendingRequest),originalRequestSHA);
      assert.deepEqual(corrected.mechanical.rooms[1],pendingRequest.mechanical.rooms[1]);
      assert.ok(corrected.mechanical.rooms[0].envelope.source.includes(fill.source));
      for(const bad of [{value:0},{value:101},{value:NaN},{source:''},{confirmed:false},{spaceId:'foreign'},{objectId:'foreign'}])assert.throws(()=>fillRoomEnvelopeU(pendingRequest,{...fill,...bad}));
      assert.throws(()=>fillRoomEnvelopeU(corrected,fill));
      console.log(JSON.stringify({fixture:name,directUFill:true,negativeInputs:8,originalRequestUnchanged:true}));
      const fileFor=value=>new File([JSON.stringify(value)],'room-request.json',{type:'application/json'});
      const valid=await readRoomCoordinationExportRequest(fileFor(corrected),state);
      assert.deepEqual(valid,corrected);
      assert.equal(await readRoomCoordinationExportRequest(undefined,state),undefined);
      await assert.rejects(readRoomCoordinationExportRequest(fileFor(oldRequest),state),/版本不一致/);
      await assert.rejects(readRoomCoordinationExportRequest(fileFor({...corrected,scheduleTaskId:'independent'}),state),/门窗表/);
      await assert.rejects(readRoomCoordinationExportRequest(fileFor(corrected),{...state,canExport:false}),/先运行/);
      const partialSHA=sha(partialThermal.bytes);
      const reissued=await createProductionDelivery(windowWorkspace,{createdAt:'2026-12-27T00:03:00Z',projectBaseline:windowBase,roomCoordination:valid});
      const reissuedReview=await reviewProductionDelivery(reissued.bytes);
      const resolved=compareDeliveryReviews(partialRoomReview,reissuedReview).roomEvidenceComparison;
      assert.equal(resolved.comparable,true);
      assert.equal(resolved.rooms.find(r=>r.spaceId==='R0').after.sensibleW,room(windowAfter,'R0').sensibleW);
      assert.ok(!resolved.rooms.find(r=>r.spaceId==='R0').afterIssues.some(i=>i.objectId===opening.id&&i.field==='uWM2K'));
      assert.equal(resolved.rooms.find(r=>r.spaceId==='R1').change,'unchanged');
      assert.equal(reissuedReview.tasks.find(t=>t.id==='independent').resultSHA256,partialRoomReview.tasks.find(t=>t.id==='independent').resultSHA256);
      assert.equal(sha(partialThermal.bytes),partialSHA);assert.equal(reissuedReview.engineeringApproved,false);
      console.log(JSON.stringify({fixture:name,explicitConditionReissued:true,restoredSensibleW:resolved.rooms.find(r=>r.spaceId==='R0').after.sensibleW,independentRoomAndPumpUnchanged:true}));
      const noReceipt=compareDeliveryReviews(priorReview,windowAfter.received).roomEvidenceComparison;
      assert.equal(noReceipt.comparable,false);
      assert.ok(noReceipt.reasons.includes('missing-room-receipt'));
      assert.deepEqual(noReceipt.rooms,[]);
      const {createDesignArchive}=await import('../dist/core/bim-exchange.js');
      const rehashSupplement=(path,content)=>{
        const m=new Map(windowAfter.members),read=name=>JSON.parse(decode.decode(m.get(name)));
        const manifest=read('manifest.json'),index=read('delivery-index.json');
        const put=(name,bytes)=>{m.set(name,bytes);for(const row of [...manifest.files,...index.files].filter(f=>f.name===name)){row.bytes=bytes.length;row.sha256=sha(bytes);}};
        if(content===null){m.delete(path);manifest.files=manifest.files.filter(f=>f.name!==path);index.files=index.files.filter(f=>f.name!==path);}
        else put(path,content);
        put('delivery-index.json',new TextEncoder().encode(JSON.stringify(index,null,2)+'\n'));
        m.set('manifest.json',new TextEncoder().encode(JSON.stringify(manifest,null,2)+'\n'));
        return createDesignArchive([...m].map(([name,content])=>({name,content})));
      };
      for(const path of ['room-coordination/mechanical.json','room-coordination/index.json','room-coordination/room-1/plan.svg']){
        const previous=windowBefore.members.get(path);
        assert.notDeepEqual(previous,windowAfter.members.get(path));
        await assert.rejects(receiveStageDelivery(rehashSupplement(path,previous)),/Room coordination: replay file mismatch/);
      }
      await assert.rejects(receiveStageDelivery(rehashSupplement('room-coordination/equipment.csv',null)),/Room coordination: file coverage mismatch/);
      const windowCost=compareDeliveryReviews(windowBefore.received,windowAfter.received).finishCostChanges[0];
      assert.equal(windowCost.comparable,true);assert.ok(Math.abs(windowCost.knownSubtotalDelta-delta*(-opening.height*10+.2*30))<1e-8);
      const area=x=>x.quantities.rows.find(q=>q.id===opening.id).area;
      assert.ok(Math.abs(area(windowAfter)-area(windowBefore)-opening.height*delta)<1e-8);
      const level=windowWorkspace.project.bim.authoring.walls.find(w=>w.id===opening.wallId).levelId;
      assert.notDeepEqual(windowBefore.members.get(modelPrefix+'BIM-plan-'+level+'.dxf'),windowAfter.members.get(modelPrefix+'BIM-plan-'+level+'.dxf'));
      assert.equal(windowBefore.received.tasks.find(t=>t.id==='independent').resultSHA256,windowAfter.received.tasks.find(t=>t.id==='independent').resultSHA256);
      assert.deepEqual(windowBefore.members.get('drawings/plumbing/independent-001.dxf'),windowAfter.members.get('drawings/plumbing/independent-001.dxf'));
      windowTask.input.finishOptions.pairs[0].rooms[0].floor.rate=null;
      await bindWindow();const windowPartial=await issueWindow();
      const refused=compareDeliveryReviews(windowAfter.received,windowPartial.received).finishCostChanges[0];
      assert.deepEqual(refused.reasons,['different-conditions']);assert.equal(refused.knownSubtotalDelta,null);assert.equal(refused.wholeProjectBudgetDelta,null);
      assert.equal(sha(windowBefore.d.bytes),oldWindowSHA);
      console.log(JSON.stringify({fixture:name,windowAreaDeltaM2:area(windowAfter)-area(windowBefore),knownSubtotalDelta:windowCost.knownSubtotalDelta,missingPriceRefused:true,independentPumpUnchanged:true,oldArchiveSHA256:oldWindowSHA,newArchiveSHA256:sha(windowAfter.d.bytes)}));

      const row=(p,id)=>p.quantities.rows.find(x=>x.id===id);
      assert.ok(Math.abs(row(after,'DOOR').area-row(before,'DOOR').area-.42)<1e-8);
      assert.deepEqual(row(after,'PIPE'),row(before,'PIPE'));
      const task=(p,id)=>p.report.tasks.find(x=>x.id===id);
      assert.equal(task(after,'independent').resultSHA256,task(before,'independent').resultSHA256);
      assert.ok(Math.abs(task(after,'maint').result.results.upstream.knownSubtotal-task(before,'maint').result.results.upstream.knownSubtotal+7.6)<1e-8);
      assert.deepEqual(after.files.get('drawings/plumbing/independent-001.dxf'),before.files.get('drawings/plumbing/independent-001.dxf'));
      await assert.rejects(receiveStageDelivery(after.bytes,{expectedSHA256:before.digest}),/SHA-256/);
      assert.throws(()=>execFileSync(process.execPath,args,{stdio:'pipe',timeout:120000}),/existing evidence/);
      assert.equal(sha(fs.readFileSync(join(dir,name+'-before.zip'))),before.digest);
      assert.equal(sha(fs.readFileSync(join(dir,name+'-after.zip'))),after.digest);
    }
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

{
const {createBuildingProject,normalizeBuildingProject}=await import('../dist/core/building-project.js');
const {emptyBimData}=await import('../dist/core/bim-schema.js');
const {emptyAuthoringData}=await import('../dist/core/bim-authoring.js');
const {hashJSON}=await import('../dist/core/production-data.js');
const {buildRoomOpeningDelivery:openingDelivery,verifyRoomOpeningDelivery:verifyOpening}=await import('../dist/core/hvac/room-opening-delivery.js');
const {roomConditionTargets,fillRoomCondition,fillRoomEnvelopeU,serializeRoomCoordinationRequest,readRoomCoordinationExportRequest,previewRoomCoordination}=await import('../dist/design-production-ui.js');
const S='Public synthetic test source';
async function openingFixture(width,depth,id){
 const p=createBuildingProject({floorCount:2});
 Object.assign(p,{id,schemaVersion:2,spaces:[],walls:[],openings:[],program:[],bim:emptyBimData()});
 p.site.northDegrees=20;
 p.bim.systems=[{id:'SYS',name:'Public test air',discipline:'mechanical'}];
 const a=p.bim.authoring=emptyAuthoringData(),rooms=[],basis={source:S,confirmed:true};
 const xy=[[1,1],[1+width,1],[1+width,1+depth],[1,1+depth]];
 a.nodes=xy.map(([x,y],i)=>({id:'N'+i,buildingId:p.buildings[0].id,x,y}));
 for(const {id:levelId} of p.levels){
  const spaceId=levelId+'-R',terminalId=levelId+'-T';
  const boundary=xy.map((_,i)=>{
   const wallId=levelId+'-W'+i;
   a.walls.push({id:wallId,startNodeId:'N'+i,endNodeId:'N'+((i+1)%4),levelId,kind:'external',thickness:.2,heightMode:'fixed',height:3});
   return {wallId};
  });
  a.rooms.push({id:spaceId,levelId,boundary});
  a.openings.push({id:levelId+'-G',wallId:boundary[0].wallId,kind:'window',anchor:'end',offset:2,width:2,height:1.5,sill:.8},
   {id:levelId+'-D',wallId:boundary[2].wallId,kind:'door',offset:2,width:1,height:2,sill:0});
  p.bim.elements.push({id:terminalId,name:terminalId,category:'equipment',levelId,systemId:'SYS',
   geometry:{kind:'box',x:5,y:3,z:2.4,width:.5,depth:.4,height:.25,rotation:30}});
  rooms.push({spaceId,geometry:{...basis},
   envelope:{...basis,components:[...boundary.map(e=>({objectId:e.wallId,uWM2K:.5})),
    {objectId:levelId+'-G',uWM2K:2,azimuthDeg:160,shgc:.4,irradianceWM2:350},
    {objectId:levelId+'-D',uWM2K:1.5}]},
   design:{...basis,temperatureC:25,relativeHumidity:.55,minimumSupplyM3S:.03,outdoorM3SPerPerson:.004,outdoorM3SPerM2:.0002},
   use:{...basis,purpose:'Synthetic gallery',occupants:6,sensibleWPerPerson:75,otherSensibleW:150,moistureKgSPerPerson:.00001,otherMoistureKgS:.00002},
   terminal:{...basis,objectId:terminalId,maximumFlowM3S:.13}});
 }
 const supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}};
 const project=normalizeBuildingProject(p);
 return {project,expectedProjectSHA256:await hashJSON(project),sourceRevision:'public-fixture-1',
  condition:{...basis,conditionId:'summer',period:'12:00-13:00 local',outdoorC:35,supply},rooms};
}

for(const [name,w,d] of [['office',8,5],['warehouse',12,7]])test(name+' numeric condition repair',async()=>{
 const input=await openingFixture(w,d,'SYNTH-'+name),baseline=await openingDelivery(input),spaceId=input.rooms[0].spaceId;
 const pending={mechanical:structuredClone(input)};pending.mechanical.rooms[0].use.occupants=null;pending.mechanical.rooms[0].design.temperatureC=null;pending.mechanical.rooms[0].design.relativeHumidity=null;
 const before=await hashJSON(pending),partial=await openingDelivery(pending.mechanical);assert.equal(partial.rooms[0].sensibleW,null);
 assert.deepEqual(partial.rooms[1],baseline.rooms[1]);
 const targets=roomConditionTargets(pending);assert.equal(targets.length,3);let next=pending;
 for(const [group,field,value] of [['use','occupants',6],['design','temperatureC',25],['design','relativeHumidity',.55]]){
  const edit={spaceId,objectId:spaceId,group,field,value,source:'explicit synthetic evidence',confirmed:true};
  for(const bad of [{objectId:'foreign'},{spaceId:'foreign'},{field:'unknown'},{source:''},{confirmed:false},{value:-1},{value:Infinity}])assert.throws(()=>fillRoomCondition(next,{...edit,...bad}));
  next=fillRoomCondition(next,edit);assert.throws(()=>fillRoomCondition(next,edit));
 }
 assert.throws(()=>fillRoomCondition(pending,{spaceId,objectId:spaceId,group:'use',field:'occupants',value:1.5,source:S,confirmed:true}));
 assert.equal(await hashJSON(pending),before);assert.equal(roomConditionTargets(next).length,0);
 const repaired=await openingDelivery(next.mechanical);await verifyOpening(next.mechanical,repaired);
 assert.equal(repaired.rooms[0].sensibleW,baseline.rooms[0].sensibleW);assert.deepEqual(repaired.rooms[1],baseline.rooms[1]);
 assert.equal(repaired.rooms[0].minimumOutdoorM3S,baseline.rooms[0].minimumOutdoorM3S);assert.equal(repaired.engineeringApproved,false);
 await assert.rejects(openingDelivery({...next.mechanical,expectedProjectSHA256:'0'.repeat(64)}),/stale project/);
 console.log(JSON.stringify({name,area:repaired.rooms[0].areaM2,sensibleW:repaired.rooms[0].sensibleW,independentUnchanged:true,targets:targets.length,negatives:26}));
});

for(const [name,w,d] of [['office',8,5],['warehouse',12,7]])test(name+' room condition save and reopen',async()=>{
 const {createDesignProduction,createProductionTask,normalizeDesignProduction,runDesignProduction}=await import('../dist/core/design-production.js');
 const input=await openingFixture(w,d,'SYNTH-SAVE-'+name),project=input.project;
 const workspace=createDesignProduction({project}),schedule=createProductionTask('architecture.schedules',{taskId:'schedule',project});
 schedule.input={basis:{source:S},units:'m',project:null,roomData:[],openingData:[]};
 schedule.spaceIds=input.rooms.map(r=>r.spaceId);schedule.objectIds=project.bim.authoring.openings.map(o=>o.id);workspace.tasks.push(schedule);
 const normalized=normalizeDesignProduction(workspace),report=await runDesignProduction(normalized,{createdAt:'2026-12-28T00:00:00Z'});
 assert.equal(report.tasks.find(t=>t.id==='schedule').status,'calculated');
 const state={canExport:true,workspace:normalized,report},baseline=await openingDelivery(input);
 const request={expectedWorkspaceSHA256:await hashJSON(normalized),scheduleTaskId:'schedule',mechanical:structuredClone(input)};
 delete request.mechanical.project;
 const first=request.mechanical.rooms[0],spaceId=first.spaceId;first.use.occupants=null;first.design.temperatureC=null;
 const original=await hashJSON(request);
 const partial=await openingDelivery({...request.mechanical,project});assert.equal(partial.rooms[0].sensibleW,null);
 const corrected=fillRoomCondition(request,{spaceId,objectId:spaceId,group:'use',field:'occupants',value:6,source:'explicit synthetic occupancy',confirmed:true});
 const saved=await serializeRoomCoordinationRequest(corrected,state);
 const file=new File([saved.text],'room-request.json',{type:'application/json'}),reopened=await readRoomCoordinationExportRequest(file,state);
 assert.equal(saved.requestSHA256,await hashJSON(reopened));assert.deepEqual(reopened,corrected);
 assert.equal(roomConditionTargets(reopened).length,1);assert.equal(await hashJSON(request),original);
 const repaired=fillRoomCondition(reopened,{spaceId,objectId:spaceId,group:'design',field:'temperatureC',value:25,source:'explicit synthetic temperature',confirmed:true});
 const actual=await openingDelivery({...repaired.mechanical,project});await verifyOpening({...repaired.mechanical,project},actual);
 assert.equal(actual.rooms[0].sensibleW,baseline.rooms[0].sensibleW);assert.deepEqual(actual.rooms[1],baseline.rooms[1]);assert.equal(actual.engineeringApproved,false);
 for(const bad of [{...corrected,expectedWorkspaceSHA256:'0'.repeat(64)},{...corrected,mechanical:{...corrected.mechanical,expectedProjectSHA256:'0'.repeat(64)}},{...corrected,scheduleTaskId:'foreign'}])await assert.rejects(serializeRoomCoordinationRequest(bad,state));
 await assert.rejects(serializeRoomCoordinationRequest(corrected,{...state,canExport:false}));
 console.log(JSON.stringify({name,savedBytes:file.size,sha:saved.requestSHA256,remainingBeforeReopen:1,sensibleW:actual.rooms[0].sensibleW,independentUnchanged:true,negativeCases:4}));
});

for(const [name,w,d] of [['office',8,5],['warehouse',12,7]])test(name+' room coordination live preview',async()=>{
 const {createDesignProduction,createProductionTask,normalizeDesignProduction,runDesignProduction,createProductionDelivery}=await import('../dist/core/design-production.js');
 const input=await openingFixture(w,d,'SYNTH-PREVIEW-'+name),project=input.project;
 const workspace=createDesignProduction({project}),schedule=createProductionTask('architecture.schedules',{taskId:'schedule',project});
 schedule.input={basis:{source:S},units:'m',project:null,roomData:[],openingData:[]};
 schedule.spaceIds=input.rooms.map(r=>r.spaceId);schedule.objectIds=project.bim.authoring.openings.map(o=>o.id);workspace.tasks.push(schedule);
 const normalized=normalizeDesignProduction(workspace),createdAt='2026-12-28T00:00:00Z',report=await runDesignProduction(normalized,{createdAt});
 const state={canExport:true,workspace:normalized,report},request={expectedWorkspaceSHA256:await hashJSON(normalized),scheduleTaskId:'schedule',mechanical:structuredClone(input)};
 delete request.mechanical.project;
 const spaceId=request.mechanical.rooms[0].spaceId;request.mechanical.rooms[0].use.occupants=null;
 const original=await hashJSON(request),originalState=await hashJSON(state),partial=await previewRoomCoordination(request,state);
 assert.equal(partial.binding.rooms[0].sensibleW,null);assert.ok(partial.issues[0].issues.length);assert.equal(partial.previewOnly,true);assert.equal(partial.liveWorkspaceVerified,false);
 const repaired=fillRoomCondition(request,{spaceId,objectId:spaceId,group:'use',field:'occupants',value:6,source:S,confirmed:true});
 const preview=await previewRoomCoordination(repaired,state),native=await createProductionDelivery(normalized,{createdAt,roomCoordination:repaired});
 assert.deepEqual(preview.binding,native.roomCoordination);assert.equal(preview.fileCount,native.files.filter(f=>f.name.startsWith('room-coordination/')).length);
 const independent=await openingDelivery({...repaired.mechanical,project});await verifyOpening({...repaired.mechanical,project},independent);
 assert.equal(preview.binding.rooms[0].sensibleW,independent.rooms[0].sensibleW);assert.deepEqual(preview.binding.rooms[1],partial.binding.rooms[1]);
 const analytic=(2*(w+d)*3-5)*.5*10+3*2*10+2*1.5*10+3*.4*350+6*75+150;assert.ok(Math.abs(preview.binding.rooms[0].sensibleW-analytic)<1e-8);
 assert.equal(await hashJSON(request),original);assert.equal(await hashJSON(state),originalState);assert.equal(preview.engineeringApproved,false);
 for(const bad of [{...request,expectedWorkspaceSHA256:'0'.repeat(64)},{...request,mechanical:{...request.mechanical,expectedProjectSHA256:'0'.repeat(64)}},{...request,scheduleTaskId:'foreign'}])await assert.rejects(previewRoomCoordination(bad,state));
 await assert.rejects(previewRoomCoordination(request,{...state,canExport:false}));
 console.log(JSON.stringify({name,previewFiles:preview.fileCount,bytes:preview.bytes,sensibleW:preview.binding.rooms[0].sensibleW,independentUnchanged:true,nativeMatch:true,negativeCases:4}));
});

for(const [name,w,d] of [['office',9,6],['warehouse',14,8]])test(name+' room ventilation and internal gain repair',async()=>{
 const input=await openingFixture(w,d,'SYNTH-DUTY-'+name),baseline=await openingDelivery(input),spaceId=input.rooms[0].spaceId;
 const request={mechanical:structuredClone(input)},first=request.mechanical.rooms[0];
 const edits=[['design','minimumSupplyM3S',.03,1000],['design','outdoorM3SPerPerson',.004,10],['design','outdoorM3SPerM2',.0002,10],['use','sensibleWPerPerson',75,10000],['use','moistureKgSPerPerson',.00001,.001],['use','otherSensibleW',150,100000000],['use','otherMoistureKgS',.00002,100]];
 for(const [group,field] of edits)first[group][field]=null;
 const original=await hashJSON(request),partial=await openingDelivery(request.mechanical);
 assert.equal(partial.rooms[0].sensibleW,null);assert.equal(partial.rooms[0].minimumOutdoorM3S,null);assert.deepEqual(partial.rooms[1],baseline.rooms[1]);
 assert.equal(roomConditionTargets(request).length,edits.length);let next=request;
 for(const [group,field,value,max] of edits){
  const edit={spaceId,objectId:spaceId,group,field,value,source:S,confirmed:true};
  for(const bad of [{value:-1},{value:max+1},{value:Infinity},{source:''},{confirmed:false},{objectId:'foreign'}])assert.throws(()=>fillRoomCondition(next,{...edit,...bad}));
  const unconfirmed=structuredClone(next);unconfirmed.mechanical.rooms[0][group].confirmed=false;assert.throws(()=>fillRoomCondition(unconfirmed,edit));
  next=fillRoomCondition(next,edit);assert.throws(()=>fillRoomCondition(next,edit));
 }
 assert.equal(await hashJSON(request),original);assert.equal(roomConditionTargets(next).length,0);
 const repaired=await openingDelivery(next.mechanical);await verifyOpening(next.mechanical,repaired);
 const r=repaired.rooms[0];assert.deepEqual(r,baseline.rooms[0]);assert.deepEqual(repaired.rooms[1],partial.rooms[1]);
 const outdoor=6*.004+(w-.2)*(d-.2)*.0002,heat=(2*(w+d)*3-5)*.5*10+3*2*10+2*1.5*10+3*.4*350+6*75+150;
 assert.ok(Math.abs(r.minimumOutdoorM3S-outdoor)<1e-12);assert.ok(Math.abs(r.sensibleW-heat)<1e-8);assert.ok(Math.abs(r.moistureKgS-(6*.00001+.00002))<1e-12);
 assert.equal(repaired.engineeringApproved,false);
 console.log(JSON.stringify({name,area:r.areaM2,sensibleW:r.sensibleW,minimumOutdoorM3S:r.minimumOutdoorM3S,moistureKgS:r.moistureKgS,independentUnchanged:true,negativeCases:edits.length*8}));
});

for(const [name,w,d] of [['office',9,6],['warehouse',14,8]])test(name+' explicit confirmed room condition change',async()=>{
 const input=await openingFixture(w,d,'SYNTH-CHANGE-'+name),project=input.project;
 const {createDesignProduction,createProductionTask,normalizeDesignProduction,runDesignProduction}=await import('../dist/core/design-production.js');
 const workspace=createDesignProduction({project}),schedule=createProductionTask('architecture.schedules',{taskId:'schedule',project});
 schedule.input={basis:{source:S},units:'m',project:null,roomData:[],openingData:[]};schedule.spaceIds=input.rooms.map(r=>r.spaceId);schedule.objectIds=project.bim.authoring.openings.map(o=>o.id);workspace.tasks.push(schedule);
 const normalized=normalizeDesignProduction(workspace),report=await runDesignProduction(normalized,{createdAt:'2026-12-28T00:00:00Z'}),state={canExport:true,workspace:normalized,report};
 const request={expectedWorkspaceSHA256:await hashJSON(normalized),scheduleTaskId:'schedule',mechanical:structuredClone(input)};delete request.mechanical.project;
 const original=await hashJSON(request),spaceId=input.rooms[0].spaceId,baseline=await previewRoomCoordination(request,state);
 assert.equal(roomConditionTargets(request).length,0);
 const target=roomConditionTargets(request,{includeConfirmed:true}).find(t=>t.spaceId===spaceId&&t.group==='use'&&t.field==='occupants');
 assert.equal(target.expectedValue,6);assert.equal(target.replaceExisting,true);
 const edit={...target,value:9,source:'Synthetic revised occupancy evidence',confirmed:true};
 for(const bad of [{replaceExisting:false},{expectedValue:5},{value:6},{confirmed:false},{source:''},{value:9.5},{objectId:'foreign'}])assert.throws(()=>fillRoomCondition(request,{...edit,...bad}));
 const changed=fillRoomCondition(request,edit);assert.throws(()=>fillRoomCondition(changed,edit));
 assert.equal(await hashJSON(request),original);assert.match(changed.mechanical.rooms[0].use.source,/6 → 9/);
 const saved=await serializeRoomCoordinationRequest(changed,state),reopened=await readRoomCoordinationExportRequest(new File([saved.text],'conditions.json'),state),actual=await previewRoomCoordination(reopened,state);
 assert.equal(actual.binding.rooms[0].sensibleW-baseline.binding.rooms[0].sensibleW,225);
 assert.deepEqual(actual.binding.rooms[1],baseline.binding.rooms[1]);assert.notEqual(actual.binding.requestSHA256,baseline.binding.requestSHA256);
 const independent=await openingDelivery({...reopened.mechanical,project});await verifyOpening({...reopened.mechanical,project},independent);
 assert.equal(actual.binding.rooms[0].sensibleW,independent.rooms[0].sensibleW);assert.equal(actual.engineeringApproved,false);
 await assert.rejects(previewRoomCoordination({...reopened,expectedWorkspaceSHA256:'0'.repeat(64)},state));
 console.log(JSON.stringify({name,beforeW:baseline.binding.rooms[0].sensibleW,afterW:actual.binding.rooms[0].sensibleW,deltaW:225,independentUnchanged:true,negativeCases:9}));
});

}
