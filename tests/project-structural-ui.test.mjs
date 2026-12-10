import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {createBimProject} from '../dist/core/bim-model.js';
import {buildingProjectKey} from '../dist/core/building-project.js';
import {openBuildingLibrary} from '../dist/core/building-library.js';
import {openPlatformProjectLibrary} from '../dist/core/platform-project.js';
import {createDesignProduction,createProductionTask} from '../dist/core/design-production.js';
import {createProductionController,createProductionProjectStore,attachProductionProjectModel,rebindCurrentProductionModel} from '../dist/design-production-ui.js';
import {createStructuralWorkflowController,assertCurrentStructuralModel,createStructuralConditionsDocument,readStructuralConditionsDocument,structuralWorkflowPreviewHTML,candidateTorsionReference,createStructuralConditionsDocument as createTorsionConditionsDocument,createPlateWorkflowController,plateWorkflowPreviewHTML} from '../dist/project-structural-workflow-ui.js';

const bytes=text=>new TextEncoder().encode(text).length;
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function sourceFile(value,name='explicit-structure-conditions.json'){const raw=JSON.stringify(value);return {name,size:bytes(raw),text:async()=>raw};}
async function fixture(t,{plate=false}={}){
  const indexedDB=new IDBFactory(),building=await openBuildingLibrary({indexedDB,name:'structural-ui'}),platform=await openPlatformProjectLibrary({indexedDB,name:'structural-ui'});
  t.after(()=>{building.close();platform.close();});
  const p=createBimProject({id:'PUBLIC-STRUCTURAL-UI',name:'公开结构页面验证',floorCount:1,width:24,depth:20});
  p.bim.elements.push({id:'BEAM',name:'公开解析梁',category:'beam',levelId:p.levels[0].id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'公开解析验证，非委托项目',classification:null,properties:[],geometry:{kind:'segment',start:[2,3,2],end:[6,3,2],section:'rectangle',width:.3,height:.5,wallThickness:0}});
  if(plate)p.bim.elements.push({id:'PLATE',name:'公开验证板',category:'slab',levelId:p.levels[0].id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'公开解析验证，非委托项目',classification:null,properties:[],geometry:{kind:'box',x:2,y:3,z:0,width:4,depth:3,height:.15,rotation:30}});
  const model=await building.create(p),project=await platform.ensureProjectForAlias({kind:'building',id:model.id,scope:'local'},{name:'公开工程'}),controller=createProductionController();
  controller.load(attachProductionProjectModel(createDesignProduction({name:project.name}),model,{projectId:project.id}));
  const readCurrent=async()=>({projectId:project.id,selectedBuildingId:model.id,platformProject:await platform.get(project.id),buildingRecord:await building.get(model.id)});
  const workflow=createStructuralWorkflowController(controller,{readCurrent});
  return {building,platform,model,project,controller,readCurrent,workflow};
}
function conditionDocument(f,preview){
  const p=f.controller.state().workspace.project,b=p.buildings[0],l=p.levels[0],world=v=>[b.x+v[0],b.y+v[1],l.elevation+v[2]];
  const values={nodes:[{id:'A',position:world([2,3,2]),restraints:[true,true,true,true,true,true]},{id:'B',position:world([6,3,2]),restraints:[false,false,false,false,false,false]}],
    memberAssignments:[{id:'M',objectId:'BEAM',from:'A',to:'B',materialId:'MAT',sectionId:'SEC',localY:[0,1,0]}],
    materials:[{id:'MAT',E:200e9,G:80e9,density:7850,source:'公开解析验证给定材料'}],sections:[{id:'SEC',A:.15,Iy:.003125,Iz:.001125,J:.001,source:'公开解析矩形截面及独立给定J'}],
    loadCases:[{id:'P',name:'公开解析端载',source:'公开测试端载12000N',nodalLoads:[{nodeId:'B',forces:[0,0,-12000],moments:[0,0,0]}],memberLoads:[]}],combinations:[],toleranceM:1e-9};
  return createStructuralConditionsDocument(preview,Object.fromEntries(Object.entries(values).map(([key,value])=>[key,{value,source:'公开解析验证的明确 '+key,status:'provisional'}])));
}

test('current-project preview reads saved model bytes and does not replace input or insert conditions',async t=>{
  const f=await fixture(t),before=f.controller.session(),s=await f.workflow.preview();
  assert.deepEqual(f.controller.session(),before);assert.equal(s.phase,'ready');assert.equal(s.preview.candidates[0].objectId,'BEAM');assert.equal(s.source.selectedBuildingId,f.model.id);
  const doc=f.workflow.conditionsDocument();assert.ok(Object.values(doc.conditions).every(v=>v.value===null&&v.status==='missing'));assert.ok(doc.geometryReference.nodes.every(n=>n.restraints===null));
  assert.equal(doc.projectSHA256,s.preview.project.sha256);assert.deepEqual(doc.objectIds,['BEAM']);
});

test('draft -> blocked -> explicit file -> update same two tasks -> actual numerical solve and existing session save',async t=>{
  const f=await fixture(t);await f.workflow.preview();const added=await f.workflow.apply();assert.equal(added.mode,'add');assert.equal(added.missingConditionCount,7);
  const first=f.controller.state().workspace.tasks;await f.controller.run();assert.deepEqual(f.controller.state().report.tasks.map(t=>t.status),['blocked','blocked']);
  await f.workflow.preview();const doc=conditionDocument(f,f.workflow.state().preview),before=f.controller.session();await f.workflow.loadConditionsFile(sourceFile(doc));assert.deepEqual(f.controller.session(),before);
  const applied=await f.workflow.apply();assert.equal(applied.mode,'update');assert.equal(applied.missingConditionCount,0);assert.deepEqual(f.controller.state().workspace.tasks,first);
  await f.controller.run();const r=f.controller.state().report;assert.deepEqual(r.tasks.map(t=>t.status),['prepared','calculated']);const tip=r.tasks[1].result.results.loadCases[0].nodes.find(n=>n.id==='B');assert.ok(Math.abs(tip.displacement[2]+.0004096)<1e-12);
  const store=createProductionProjectStore(f.platform,f.project.id);await store.load();await store.save(f.controller.session());
  const restored=createProductionController();restored.restore(await store.load());assert.deepEqual(restored.state().workspace,f.controller.state().workspace);assert.equal(restored.state().report,null);
  assert.ok(restored.state().workspace.sources.some(s=>s.name==='explicit-structure-conditions.json'));assert.equal(restored.state().workspace.parameters.filter(p=>p.status==='missing').length,0);
});

test('partial explicit condition updates preserve previously supplied values and unrelated user tasks',async t=>{
  const f=await fixture(t);f.controller.edit(w=>w.tasks.push(createProductionTask('energy.operational.calculate',{taskId:'USER-TASK',project:null})));
  await f.workflow.preview();await f.workflow.loadConditionsFile(sourceFile(conditionDocument(f,f.workflow.state().preview)));await f.workflow.apply();
  const before=f.controller.state().workspace;await f.workflow.preview();
  const doc=createStructuralConditionsDocument(f.workflow.state().preview,{toleranceM:{value:1e-8,status:'provisional',source:'公开测试明确调整核对容差'}});await f.workflow.loadConditionsFile(sourceFile(doc,'partial.json'));await f.workflow.apply();
  const after=f.controller.state().workspace;assert.deepEqual(after.tasks,before.tasks);
  for(const p of before.parameters){const actual=after.parameters.find(x=>x.id===p.id);if(p.id.endsWith('-toleranceM'))assert.equal(actual.value,1e-8);else assert.deepEqual(actual,p);}
});

test('a source-only model change with identical project key rejects preview/application until explicit rebind',async t=>{
  const f=await fixture(t);await f.workflow.preview();const before=f.controller.session(),changed=structuredClone(f.model.project);changed.provenance.note+=' provenance-only revision';
  assert.equal(buildingProjectKey(changed),buildingProjectKey(f.model.project));const record=await f.building.save(f.model.id,changed,{expectedRevision:1});
  await assert.rejects(()=>f.workflow.apply(),e=>e.code==='STRUCTURE_MODEL_STALE');assert.deepEqual(f.controller.session(),before);
  await assert.rejects(()=>f.workflow.preview(),/重新绑定当前模型/);assert.deepEqual(f.controller.session(),before);
  f.controller.edit(w=>Object.assign(w,attachProductionProjectModel(w,record,{projectId:f.project.id})));f.controller.rebind();await f.workflow.preview();assert.equal(f.workflow.state().source.documentRevision,2);
});

test('explicit rebind rejects a model selection change during an actual delayed library read',async t=>{
  const f=await fixture(t);await f.workflow.preview();await f.workflow.apply();await f.controller.run();
  const alternate=await f.building.create({...f.model.project,id:'PUBLIC-ALTERNATE-MODEL',name:'公开第二模型'});
  await f.platform.linkAlias(f.project.id,{kind:'building',id:alternate.id,scope:'local'},{expectedRevision:f.project.revision});
  const changed=structuredClone(f.model.project);changed.provenance.note+=' explicit rebind source update';
  const saved=await f.building.save(f.model.id,changed,{expectedRevision:1}),before=f.controller.session(),reportBefore=f.controller.state().report;
  let selection={projectId:f.project.id,buildingDocumentId:f.model.id};const gate=deferred(),started=deferred();
  const reading=rebindCurrentProductionModel(f.controller,{readSelection:()=>selection,loadProjectModel:async()=>{
    const record=await f.building.get(selection.buildingDocumentId);started.resolve();await gate.promise;return record;
  }});
  await started.promise;selection={projectId:f.project.id,buildingDocumentId:alternate.id};gate.resolve();
  await assert.rejects(()=>reading,/模型选择已变化/);assert.deepEqual(f.controller.session(),before);assert.deepEqual(f.controller.state().report,reportBefore);
  selection={projectId:f.project.id,buildingDocumentId:f.model.id};
  const result=await rebindCurrentProductionModel(f.controller,{readSelection:()=>selection,loadProjectModel:()=>f.building.get(selection.buildingDocumentId)});
  assert.equal(result.discarded,false);assert.equal(result.record.revision,2);assert.deepEqual(f.controller.state().workspace.project,saved.project);
  assert.deepEqual(f.controller.state().workspace.tasks.map(t=>t.id),before.workspace.tasks.map(t=>t.id));assert.equal(f.controller.state().report,null);
  assert.ok(f.controller.state().workspace.tasks.every(t=>t.basis.status==='provisional'));
});

test('selected-model membership, source byte digest and a second-read change are independently checked',async t=>{
  const f=await fixture(t),w=f.controller.state().workspace,records=await f.readCurrent();
  await assert.rejects(()=>assertCurrentStructuralModel(w,{...records,selectedBuildingId:'FOREIGN'}),/没有可核验/);
  const corrupt=structuredClone(records);corrupt.buildingRecord.sha256='0'.repeat(64);await assert.rejects(()=>assertCurrentStructuralModel(w,corrupt),/实际内容/);
  let count=0;const ui=createStructuralWorkflowController(f.controller,{readCurrent:async()=>{const result=await f.readCurrent();if(++count===2)result.platformProject.name+=' concurrent revision';return result;}});
  await assert.rejects(()=>ui.preview(),e=>e.code==='STRUCTURE_SOURCE_CHANGED');assert.equal(f.controller.state().workspace.tasks.length,0);
});

test('late canonical-model and file reads cannot overwrite a newer controller edit',async t=>{
  const f=await fixture(t),gate=deferred(),started=deferred(),ui=createStructuralWorkflowController(f.controller,{readCurrent:async()=>{started.resolve();await gate.promise;return f.readCurrent();}});
  const preparing=ui.preview();await started.promise;f.controller.edit(w=>w.name='用户较新的工作区名称');gate.resolve();await assert.rejects(()=>preparing,e=>e.code==='STRUCTURE_OPERATION_STALE');assert.equal(f.controller.state().workspace.name,'用户较新的工作区名称');
  await f.workflow.preview();const raw=JSON.stringify(conditionDocument(f,f.workflow.state().preview)),fileGate=deferred(),fileStarted=deferred();
  const importing=f.workflow.loadConditionsFile({name:'late.json',size:bytes(raw),text:async()=>{fileStarted.resolve();await fileGate.promise;return raw;}});
  await fileStarted.promise;f.controller.edit(w=>w.name='文件读取期间的新名称');fileGate.resolve();await assert.rejects(()=>importing,e=>e.code==='STRUCTURE_OPERATION_STALE');assert.equal(f.controller.state().workspace.name,'文件读取期间的新名称');assert.equal(f.controller.state().workspace.tasks.length,0);
});

test('wrong-model or malformed conditions never mutate current input and disable staged apply',async t=>{
  const f=await fixture(t);await f.workflow.preview();const doc=conditionDocument(f,f.workflow.state().preview),before=f.controller.session();
  doc.projectSHA256='0'.repeat(64);await assert.rejects(()=>f.workflow.loadConditionsFile(sourceFile(doc)),e=>e.code==='CONDITION_SOURCE_STALE');assert.deepEqual(f.controller.session(),before);assert.equal(f.workflow.state().canApply,false);
  await f.workflow.preview();await assert.rejects(()=>f.workflow.loadConditionsFile({name:'broken.json',size:1,text:async()=>'{'}));assert.deepEqual(f.controller.session(),before);
  const valid=conditionDocument(f,f.workflow.state().preview);valid.conditions.materials.source='';await f.workflow.preview();await assert.rejects(()=>f.workflow.loadConditionsFile(sourceFile(valid)),/实际来源/);assert.deepEqual(f.controller.session(),before);
});

test('manual changes to generated task contracts are retained and cannot be silently replaced by a file',async t=>{
  const f=await fixture(t);await f.workflow.preview();await f.workflow.apply();
  f.controller.edit(w=>w.tasks[0].input.name='用户修改的分析名称');const before=f.controller.session();await f.workflow.preview();await f.workflow.loadConditionsFile(sourceFile(conditionDocument(f,f.workflow.state().preview)));
  await assert.rejects(()=>f.workflow.apply(),e=>e.code==='STRUCTURE_CHAIN_CHANGED');assert.deepEqual(f.controller.session(),before);
  f.controller.edit(w=>w.tasks=w.tasks.slice(0,1));assert.equal(f.workflow.state().mode,'conflict');assert.equal(f.workflow.state().canApply,false);
});

test('condition template scope is checked and rendered model/file names are escaped',async t=>{
  const f=await fixture(t);await f.workflow.preview();const p=f.workflow.state().preview,doc=createStructuralConditionsDocument(p);doc.objectIds=['FOREIGN'];assert.throws(()=>readStructuralConditionsDocument(JSON.stringify(doc),p),/构件范围/);
  const s=f.workflow.state();s.preview.candidates[0].name='<img src=x onerror=alert(1)>';s.conditionFile={name:'<script>attack</script>',fieldCount:7};const html=structuralWorkflowPreviewHTML(s);
  assert.ok(html.includes('&lt;img'));assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));assert.ok(html.includes('未纳入本次杆系'));
});

test('current BIM plate preview -> explicit source -> blocked task -> actual solve without duplicating tasks',async t=>{
  const f=await fixture(t,{plate:true}),ui=createPlateWorkflowController(f.controller,{readCurrent:f.readCurrent}),before=f.controller.session();
  const p=await ui.preview();assert.deepEqual(f.controller.session(),before);
  const candidate=p.candidates.find(x=>x.objectId==='PLATE');assert.ok(candidate);assert.equal(candidate.lengthM,4);assert.equal(candidate.widthM,3);assert.equal(candidate.thicknessM,.15);
  await assert.rejects(()=>ui.apply('BEAM','not a plate'),e=>e.code==='PLATE_SCOPE');
  await assert.rejects(()=>ui.apply('PLATE',' '));assert.deepEqual(f.controller.session(),before);
  const {taskId}=await ui.apply('PLATE','公开合成验证，明确均质矩形板；非委托工程'),task=f.controller.state().workspace.tasks.find(t=>t.id===taskId);
  assert.equal(task.input.expectedProjectSHA256,p.source.modelSHA256);assert.deepEqual(task.objectIds,['PLATE']);assert.equal(task.input.material.EPa,null);
  for(const e of Object.values(task.input.edgeRestraints))assert.deepEqual(e.fixed,[null,null,null]);
  await f.controller.run();assert.equal(f.controller.state().report.tasks[0].status,'blocked');
  f.controller.edit(w=>{const x=w.tasks.find(t=>t.id===taskId).input,source='公开解析给定条件';
    x.material={EPa:30e9,nu:.2,shearCorrection:5/6,source,shearCorrectionSource:source};
    x.mesh={subdivisionsX:4,subdivisionsY:4};x.loading={pressurePa:1000,source};x.foundation={modulusNPerM3:0,source};
    x.edgeRestraints={left:{fixed:[true,false,true],source},right:{fixed:[true,false,true],source},bottom:{fixed:[true,true,false],source},top:{fixed:[true,true,false],source}};
  });
  await f.controller.run();const result=f.controller.state().report.tasks[0];assert.equal(result.status,'calculated',JSON.stringify(result.error));assert.equal(result.result.results.analysis.execution.appliedForceN,12000);assert.equal(result.result.readyForConstruction,false);
  const again=await ui.preview();assert.ok(!again.candidates.some(x=>x.objectId==='PLATE'));assert.ok(again.excluded.some(x=>x.objectId==='PLATE'&&x.reason.includes('已有')));
  assert.equal(f.controller.state().workspace.tasks.length,1);
});
test('plate preview rejects late edits and source-only model change without changing tasks',async t=>{
  const f=await fixture(t,{plate:true}),gate=deferred(),started=deferred(),ui=createPlateWorkflowController(f.controller,{readCurrent:async()=>{started.resolve();await gate.promise;return f.readCurrent();}});
  const pending=ui.preview();await started.promise;f.controller.edit(w=>w.name='用户新编辑');gate.resolve();await assert.rejects(()=>pending,e=>e.code==='PLATE_PREVIEW_STALE');assert.equal(f.controller.state().workspace.tasks.length,0);
  await ui.preview();const changed=structuredClone(f.model.project);changed.provenance.note+=' source change';await f.building.save(f.model.id,changed,{expectedRevision:1});
  const before=f.controller.session();await assert.rejects(()=>ui.apply('PLATE','旧版依据'),e=>e.code==='STRUCTURE_MODEL_STALE');assert.deepEqual(f.controller.session(),before);
});
test('plate candidate display escapes source object names',async t=>{
  const f=await fixture(t,{plate:true}),ui=createPlateWorkflowController(f.controller,{readCurrent:f.readCurrent});await ui.preview();const s=ui.state();
  s.candidates.find(x=>x.objectId==='PLATE').name='<script>attack</script>';const html=plateWorkflowPreviewHTML(s);assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));
});

import {geometricTorsionReference} from '../dist/core/structural/geometric-torsion-reference.js';

test('geometric Saint-Venant references match independent synthetic stress/warping FEM brackets',()=>{
  for(const [width,height,lower,upper] of [[1,1,.14013207816869633,.14078040908333023],[2,1,.45576175318271817,.4585526524235175],[12,1,3.7736050748270666,3.8048168267226257]]){
    const ref=geometricTorsionReference({section:'rectangle',width,height});
    assert.ok(ref.geometricJm4>lower&&ref.geometricJm4<upper);
    assert.ok(ref.seriesTailBoundM4/ref.geometricJm4<1e-7);
    assert.equal(ref.solverEligible,false);assert.equal(ref.effectivePropertiesVerified,false);
    assert.ok(Math.abs(geometricTorsionReference({section:'rectangle',width:height,height:width}).geometricJm4-ref.geometricJm4)<1e-12);
    assert.ok(Math.abs(geometricTorsionReference({section:'rectangle',width:3*width,height:3*height}).geometricJm4/ref.geometricJm4-81)<1e-10);
    assert.ok(ref.geometricJm4<width*height*(width*width+height*height)/12);
  }
  assert.ok(Math.abs(geometricTorsionReference({section:'circle',diameter:1}).geometricJm4-Math.PI/32)<1e-12);
  assert.ok(Math.abs(geometricTorsionReference({section:'circle',diameter:1,wallThickness:.1}).geometricJm4-Math.PI/32*(1-.8**4))<1e-12);
  for(const p of [null,{}, {section:'rectangle',width:1,height:1,wallThickness:.1},{section:'rectangle',width:1,height:0},{section:'rectangle',width:Infinity,height:1},{section:'circle',diameter:1,wallThickness:.5},{section:'circle',diameter:1,wallThickness:-1},{section:'circle',diameter:'1'}])assert.equal(geometricTorsionReference(p),null);
});

test('torsion references remain presentation-only and cannot fill structural task conditions',()=>{
  const candidate={objectId:'PUBLIC-TEST',category:'column',geometry:{kind:'box',width:1,depth:2}};
  assert.equal(candidateTorsionReference(candidate).solverEligible,false);
  assert.equal(candidateTorsionReference({...candidate,category:'slab'}),null);
  assert.equal(candidateTorsionReference({...candidate,geometry:{kind:'segment',section:'rectangle',width:1,height:1,wallThickness:.1}}),null);
  const preview={canApply:true,project:{sha256:'a'.repeat(64)},selection:{objectIds:['PUBLIC-TEST']},conditions:[{key:'sections'}],candidates:[candidate],geometryDraft:{sections:[{id:'SEC',J:null}]}};
  const before=JSON.stringify(preview),doc=createTorsionConditionsDocument(preview);
  assert.equal(JSON.stringify(preview),before);
  assert.equal(doc.geometryReference.geometricTorsionReferences[0].reference.solverEligible,false);
  assert.equal(doc.geometryReference.sections[0].J,null);
  assert.equal(doc.conditions.sections.value,null);
  assert.equal(readStructuralConditionsDocument(JSON.stringify(doc),preview).sections.value,null);
});
