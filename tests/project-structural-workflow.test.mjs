import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBimProject} from '../dist/core/bim-model.js';
import {normalizeBuildingProject,buildingProjectKey} from '../dist/core/building-project.js';
import {createDesignProduction,createProductionTask,runDesignProduction,createProductionDelivery} from '../dist/core/design-production.js';
import {previewStructuralWorkflow,applyStructuralWorkflow,buildStructuralObjectMap,buildStructuralObjectConnectivityReview} from '../dist/core/project-structural-workflow.js';
import {hashJSON} from '../dist/core/production-data.js';

// Public analytical fixture only. No private project name, geometry or conditions.
const time={createdAt:'2026-12-09T07:00:00.000Z'};
const near=(a,b,tolerance=1e-10)=>assert.ok(Math.abs(a-b)<=tolerance*Math.max(1,Math.abs(b)),`${a} != ${b}`);
const fixed=[true,true,true,true,true,true],free=[false,false,false,false,false,false];
function element(project,id,category,geometry,levelId=project.levels[0].id){return {id,name:'公开解析验证 '+id,category,levelId,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'公开合成软件验证，非实际委托工程',classification:null,properties:[],geometry};}
function fixture({length=4,floorCount=1}={}){
  const project=createBimProject({id:'PUBLIC-STRUCTURAL-WORKFLOW',name:'公开结构阶段验证',floorCount,width:24,depth:20});
  project.bim.elements.push(element(project,'TEST-BEAM','beam',{kind:'segment',start:[2,3,2],end:[2+length,3,2],section:'rectangle',width:.3,height:.5,wallThickness:0}));
  const workspace=createDesignProduction({project:normalizeBuildingProject(project)});workspace.requiredDisciplines=['structure'];return workspace;
}
function explicitConditions(workspace,{length=4}={}){
  const b=workspace.project.buildings[0],l=workspace.project.levels[0],world=p=>[p[0]+b.x,p[1]+b.y,p[2]+l.elevation];
  const values={
    nodes:[{id:'ROOT',position:world([2,3,2]),restraints:fixed},{id:'TIP',position:world([2+length,3,2]),restraints:free}],
    memberAssignments:[{id:'FRAME-MEMBER',objectId:'TEST-BEAM',from:'ROOT',to:'TIP',materialId:'MAT',sectionId:'SEC',localY:[0,1,0]}],
    materials:[{id:'MAT',E:200e9,G:80e9,density:7850,source:'公开解析测试明确材料，不是项目默认材料'}],
    sections:[{id:'SEC',A:.15,Iy:.003125,Iz:.001125,J:.001,source:'公开解析矩形几何，J 为明确独立测试值'}],
    loadCases:[{id:'P',name:'公开竖向端载',source:'解析验证明确 12000 N，不是工程荷载',nodalLoads:[{nodeId:'TIP',forces:[0,0,-12000],moments:[0,0,0]}],memberLoads:[]}],
    combinations:[],toleranceM:1e-9,
  };
  return Object.fromEntries(Object.entries(values).map(([key,value])=>[key,{value,source:'公开解析验证的显式 '+key,status:'provisional'}]));
}

test('preview is read-only, derives real axes and rectangular moments without engineering defaults',async()=>{
  const w=fixture(),before=structuredClone(w),p=await previewStructuralWorkflow(w);
  assert.deepEqual(w,before);assert.equal(p.canApply,true);assert.deepEqual(p.selection.objectIds,['TEST-BEAM']);assert.equal(p.candidates.length,1);
  const c=p.candidates[0],b=w.project.buildings[0],l=w.project.levels[0];
  assert.deepEqual(c.axis.start,[b.x+2,b.y+3,l.elevation+2]);assert.deepEqual(c.axis.end,[b.x+6,b.y+3,l.elevation+2]);near(c.axis.lengthM,4);
  assert.deepEqual(c.localY,[0,1,0]);assert.deepEqual(c.localZ,[0,0,1]);near(c.geometricSection.A,.15);near(c.geometricSection.Iy,.003125);near(c.geometricSection.Iz,.001125);assert.equal(c.geometricSection.J,null);
  assert.ok(p.conditions.every(c=>c.value===null&&c.status==='missing'));assert.ok(p.geometryDraft.nodes.every(n=>n.restraints===null));assert.ok(p.geometryDraft.memberAssignments.every(m=>m.materialId===null));assert.equal(p.geometryDraft.sections[0].J,null);
  assert.equal(p.project.sha256,await hashJSON(w.project));assert.equal(p.project.key,buildingProjectKey(w.project));assert.equal(p.readyForConstruction,false);
});

test('rotated box column uses actual centroid and section axes',async()=>{
  const w=fixture(),g={kind:'box',x:2,y:3,z:.5,width:.4,depth:.6,height:3,rotation:90};
  w.project.bim.elements[0].category='column';w.project.bim.elements[0].geometry=g;
  const p=await previewStructuralWorkflow(w),c=p.candidates[0],b=w.project.buildings[0],l=w.project.levels[0];
  c.axis.start.forEach((v,i)=>near(v,[b.x+1.7,b.y+3.2,l.elevation+.5][i]));near(c.axis.lengthM,3);
  c.localY.forEach((v,i)=>near(v,[0,1,0][i]));c.localZ.forEach((v,i)=>near(v,[-1,0,0][i]));near(c.geometricSection.A,.24);near(c.geometricSection.Iy,.0072);near(c.geometricSection.Iz,.0032);
});

test('vertical and reverse segment axes agree with native profile conventions; annulus is geometric only',async()=>{
  for(const end of [[2,3,5],[2,3,-1]]){
    const w=fixture();w.project.bim.elements[0].geometry={kind:'segment',start:[2,3,2],end,section:'circle',diameter:.4,wallThickness:.05};
    const c=(await previewStructuralWorkflow(w)).candidates[0],direction=end[2]>2?1:-1;
    assert.deepEqual(c.localY,[direction,0,0]);near(c.localZ[1],1);near(c.geometricSection.A,Math.PI*(.4**2-.3**2)/4);near(c.geometricSection.Iy,Math.PI*(.4**4-.3**4)/64);near(c.geometricSection.Iz,c.geometricSection.Iy);assert.equal(c.geometricSection.J,null);
  }
});

test('whole project walls slabs and foundations stay excluded even when selecting one actual beam',async()=>{
  const w=fixture();w.project.bim.elements.push(element(w.project,'TEST-FOUNDATION','foundation',{kind:'box',x:1,y:1,z:-.5,width:8,depth:8,height:.4,rotation:0}));
  w.project.bim.elements.push(element(w.project,'TEST-SLAB','slab',{kind:'box',x:1,y:1,z:2.5,width:8,depth:8,height:.2,rotation:0}));
  w.project.walls.push({id:'TEST-WALL',name:'公开墙体验证',levelId:w.project.levels[0].id,x1:2,y1:3,x2:8,y2:3,thickness:.2,height:2.5,kind:'internal',locked:false});
  const p=await previewStructuralWorkflow(w,{objectIds:['TEST-BEAM']});
  assert.ok(p.unsupported.some(x=>x.category==='foundation'));assert.ok(p.unsupported.some(x=>x.category==='slab'));assert.ok(p.unsupported.some(x=>x.category==='wall'));
  assert.ok(p.unsupported.every(x=>x.reason));assert.ok(p.issues.some(x=>/完整结构体系/.test(x.message)));assert.equal(p.engineeringApproved,false);
});

test('unsupported or no beams produce a visible empty preview, never an automatic example',async()=>{
  const w=fixture();w.project.bim.elements[0].geometry={kind:'box',x:2,y:3,z:2,width:4,depth:.3,height:.5,rotation:0};
  const p=await previewStructuralWorkflow(w);assert.equal(p.candidates.length,0);assert.equal(p.canApply,false);assert.ok(p.unsupported.some(x=>x.objectId==='TEST-BEAM'));
  await assert.rejects(()=>applyStructuralWorkflow(w,p),/没有可以建立任务/);
  await assert.rejects(()=>previewStructuralWorkflow(createDesignProduction()),/尚未关联 BIM/);
  await assert.rejects(()=>previewStructuralWorkflow(fixture(),{objectIds:['NOT-IN-PROJECT']}),/不属于当前模型/);
});

test('coincident endpoints are not welded and incomplete draft conditions cannot be executed',async()=>{
  const w=fixture();w.project.bim.elements.push(element(w.project,'TEST-BEAM-2','beam',{kind:'segment',start:[6,3,2],end:[9,3,2],section:'rectangle',width:.3,height:.5,wallThickness:0}));
  const p=await previewStructuralWorkflow(w);assert.equal(p.geometryDraft.nodes.length,4);assert.equal(p.geometryDraft.coincidentEndpointGroups.length,1);assert.equal(p.geometryDraft.coincidentEndpointGroups[0].merged,false);
  const next=await applyStructuralWorkflow(w,p),r=await runDesignProduction(next,time);
  assert.deepEqual(r.tasks.map(t=>t.status),['blocked','blocked']);assert.equal(r.summary.executedCount,0);assert.equal(next.parameters.length,7);assert.ok(next.parameters.every(x=>x.status==='missing'));
  assert.equal(next.tasks[1].bindings[0].source.id,next.tasks[0].id);assert.equal(r.readyForConstruction,false);
});

test('new structural tasks preserve user tasks, parameters, source records and missing-independent scope',async()=>{
  const w=fixture();w.tasks.push(createProductionTask('energy.operational.calculate',{taskId:'USER-WORK',project:null}));
  const structural=createProductionTask('structure.frame3d.combinations',{taskId:'USER-STRUCTURE',project:w.project});structural.objectIds=['TEST-BEAM'];w.tasks.push(structural);
  w.parameters.push({id:'USER-PARAM',label:'已有项目参数',discipline:'energy',kind:'number',unit:'kWh',value:null,status:'missing',source:'',confirmedBy:'',note:'保留'});
  w.sources.push({id:'USER-SOURCE',name:'原始资料',format:'PDF',version:'A',sha256:null,status:'pending',note:'不得覆盖'});
  const before=structuredClone(w),p=await previewStructuralWorkflow(w),next=await applyStructuralWorkflow(w,p);
  assert.deepEqual(w,before);assert.deepEqual(next.tasks.slice(0,2),before.tasks);assert.deepEqual(next.parameters[0],before.parameters[0]);assert.deepEqual(next.sources[0],before.sources[0]);assert.equal(next.revision,w.revision+1);
  await assert.rejects(()=>applyStructuralWorkflow(next,p),/重复应用/);
});

test('stale geometry and forged scope previews are rejected including a recomputed attacker hash',async()=>{
  const w=fixture(),p=await previewStructuralWorkflow(w),changed=structuredClone(w);changed.project.bim.elements[0].geometry.end[0]+=.2;
  await assert.rejects(()=>applyStructuralWorkflow(changed,p),/已过期/);
  const forged=structuredClone(p);forged.unsupported=[];forged.scope='complete-building';const {previewSHA256,...payload}=forged;forged.previewSHA256=await hashJSON(payload);
  await assert.rejects(()=>applyStructuralWorkflow(w,forged),/已过期/);
  const modified=structuredClone(p);modified.candidates[0].axis.end[0]+=10;await assert.rejects(()=>applyStructuralWorkflow(w,modified),/内容已改变/);
});

test('conditions require explicit provenance, confirmed identity and exact object coverage',async()=>{
  const w=fixture(),p=await previewStructuralWorkflow(w),conditions=explicitConditions(w);
  conditions.materials.source='';await assert.rejects(()=>applyStructuralWorkflow(w,p,{conditions}),/实际来源/);
  const confirm=explicitConditions(w);confirm.materials.status='confirmed';await assert.rejects(()=>applyStructuralWorkflow(w,p,{conditions:confirm}),/记录人/);
  const wrong=explicitConditions(w);wrong.memberAssignments.value[0].objectId='OTHER';await assert.rejects(()=>applyStructuralWorkflow(w,p,{conditions:wrong}),/恰好覆盖/);
  const origin=explicitConditions(w);origin.nodes.value[0].position[0]-=1;await assert.rejects(()=>applyStructuralWorkflow(w,p,{conditions:origin}),/轴线/);
  await assert.rejects(()=>applyStructuralWorkflow(w,p,{conditions:{unrecognized:{value:1,source:'x'}}}),/未知字段/);
});

test('actual generated dependency chain matches independent cantilever solution and full delivery binds source',async()=>{
  const w=fixture(),p=await previewStructuralWorkflow(w),next=await applyStructuralWorkflow(w,p,{conditions:explicitConditions(w)}),r=await runDesignProduction(next,time);
  assert.deepEqual(r.tasks.map(t=>t.status),['prepared','calculated']);
  const built=r.tasks[0],solved=r.tasks[1],result=solved.result.results.loadCases[0],tip=result.nodes.find(n=>n.id==='TIP'),root=result.nodes.find(n=>n.id==='ROOT');
  const P=12000,L=4,E=200e9,I=.003125;
  near(tip.displacement[2],-P*L**3/(3*E*I));near(tip.rotation[1],P*L**2/(2*E*I));near(root.reactionForces[2],P);near(root.reactionMoments[1],-P*L);
  assert.ok(result.residuals.relativeGlobalForce<=result.residuals.tolerance);assert.ok(result.residuals.relativeGlobalMoment<=result.residuals.tolerance);
  assert.equal(built.result.results.model.sourceModelHash,p.project.sha256);assert.equal(solved.upstream[0].resultSHA256,built.resultSHA256);assert.equal(solved.input.model.members[0].objectId,'TEST-BEAM');
  const delivery=await createProductionDelivery(next,time),files=new Map(delivery.files.map(f=>[f.name,f])),book=files.get('tasks/'+p.taskIds.solve+'/calculation-book.html');
  assert.ok(book?.content.includes('FRAME-MEMBER'));assert.ok(delivery.files.some(f=>f.name.endsWith('.dxf')));assert.ok(delivery.files.some(f=>f.name.endsWith('.ifc')));
  assert.equal(delivery.manifest.projectKey,p.project.key);assert.equal(delivery.manifest.readyForConstruction,false);
  for(const file of delivery.manifest.files){const content=files.get(file.name).content;assert.equal(createHash('sha256').update(content).digest('hex'),file.sha256);}
  const deliveredInput=JSON.parse(files.get('tasks/'+p.taskIds.solve+'/resolved-input.json').content);assert.equal(deliveredInput.model.sourceModelHash,p.project.sha256);
});

test('changing a real span leaves old tasks stale and new preview explicitly produces a different analyzed result',async()=>{
  const w=fixture(),p=await previewStructuralWorkflow(w),next=await applyStructuralWorkflow(w,p,{conditions:explicitConditions(w)}),first=await runDesignProduction(next,time);
  next.project.bim.elements[0].geometry.end[0]=7;next.project.revision++;
  const stale=await runDesignProduction(next,time);assert.deepEqual(stale.tasks.map(t=>t.status),['stale','stale']);
  const p2=await previewStructuralWorkflow(next),newer=await applyStructuralWorkflow(next,p2,{conditions:explicitConditions(next,{length:5})}),after=await runDesignProduction(newer,time);
  assert.deepEqual(after.tasks.slice(0,2).map(t=>t.status),['stale','stale']);assert.deepEqual(after.tasks.slice(2).map(t=>t.status),['prepared','calculated']);
  const z1=first.tasks[1].result.results.loadCases[0].nodes.find(n=>n.id==='TIP').displacement[2],z2=after.tasks[3].result.results.loadCases[0].nodes.find(n=>n.id==='TIP').displacement[2];near(z2/z1,(5/4)**3);
  assert.notEqual(p.project.sha256,p2.project.sha256);assert.notEqual(p.taskIds.build,p2.taskIds.build);assert.equal(after.readyForConstruction,false);
});


test('explicit source-candidate solver exclusion is enforced in preview and actual axis admission',async()=>{
  const {buildStructuralModelFromBim,prepareExternalStructuralTask}=await import('../dist/core/structural-design.js');
  const w=fixture(),conditions=explicitConditions(w),data=Object.fromEntries(Object.entries(conditions).map(([k,r])=>[k,r.value]));
  const input={project:w.project,modelId:'PUBLIC-ANALYSIS',basis:{source:'public synthetic exclusion control'},...data};
  const control=await buildStructuralModelFromBim(input);assert.ok(control.results.model);assert.equal(control.engineeringApproved,false);
  const preview=await previewStructuralWorkflow(w);
  for(const property of [{type:'boolean',value:false},{type:'text',value:'false'}]){
    const rejected=structuredClone(w);rejected.project.bim.elements[0].properties.push({set:'TA_SourceCandidate',name:'SolverEligible',unit:'',...property});
    const excluded=await previewStructuralWorkflow(rejected,{objectIds:['TEST-BEAM']});
    assert.equal(excluded.candidates.length,0);assert.equal(excluded.canApply,false);assert.ok(excluded.unsupported.some(o=>o.objectId==='TEST-BEAM'&&o.reason.includes('SolverEligible')));
    await assert.rejects(()=>applyStructuralWorkflow(rejected,preview),/已过期/);
    await assert.rejects(()=>buildStructuralModelFromBim({...input,project:rejected.project}),e=>e.code==='source_candidate_excluded');
    const unbound=structuredClone(control.results.model);unbound.sourceRevision=null;unbound.sourceModelHash=null;
    await assert.rejects(()=>prepareExternalStructuralTask({project:rejected.project,model:unbound,requestedScopes:['static-frame'],solver:{name:'public synthetic',version:'1'},taskId:'PUBLIC-EXTERNAL',toleranceM:1e-9,equilibriumRelativeTolerance:1e-8}),e=>e.code==='source_candidate_excluded');
  }
  const mixed=fixture();mixed.project.bim.elements.push({...structuredClone(mixed.project.bim.elements[0]),id:'REVIEW-BEAM',properties:[{set:'TA_SourceCandidate',name:'SolverEligible',type:'boolean',value:false,unit:''}]});
  const partial=await previewStructuralWorkflow(mixed);assert.deepEqual(partial.candidates.map(o=>o.objectId),['TEST-BEAM']);assert.equal(partial.canApply,true);
  const declared=fixture();declared.project.bim.elements[0].properties.push({set:'TA_SourceCandidate',name:'SolverEligible',type:'boolean',value:true,unit:''});
  const allowed=await previewStructuralWorkflow(declared);assert.equal(allowed.candidates.length,1);assert.equal(allowed.engineeringApproved,false);assert.ok(allowed.conditions.every(c=>c.value===null));
});


test('same-revision BIM structural object map enumerates all live structural categories without inferring topology',async()=>{
  const w=fixture({floorCount:2});
  w.project.bim.elements.push(element(w.project,'TEST-BEAM-L2','beam',{kind:'segment',start:[2,3,2],end:[6,3,2],section:'rectangle',width:.3,height:.5,wallThickness:0},w.project.levels[1].id));
  w.project.bim.elements.push(element(w.project,'TEST-COLUMN-L2','column',{kind:'box',x:2,y:3,z:0,width:.4,depth:.4,height:3,rotation:0},w.project.levels[1].id));
  w.project.bim.elements.push(element(w.project,'TEST-SLAB','slab',{kind:'box',x:1,y:1,z:2.5,width:8,depth:8,height:.2,rotation:0}));
  w.project.bim.elements.push(element(w.project,'TEST-FOUNDATION','foundation',{kind:'box',x:1,y:1,z:-.5,width:8,depth:8,height:.4,rotation:0}));
  w.project.walls.push({id:'TEST-WALL',name:'公开合成结构墙',levelId:w.project.levels[0].id,x1:2,y1:3,x2:8,y2:3,thickness:.2,height:2.5,kind:'internal',locked:false});
  const p=await previewStructuralWorkflow(w,{objectIds:['TEST-BEAM']});
  const map=await buildStructuralObjectMap(w,p),byId=new Map(map.objects.map(o=>[o.objectId,o]));
  assert.equal(map.project.sha256,p.project.sha256);assert.equal(map.previewSHA256,p.previewSHA256);
  assert.equal(map.floors.length,2);assert.equal(map.coverage.liveStructuralObjects,map.objects.length);assert.ok(map.coverage.liveStructuralObjects>=6);
  assert.equal(byId.get('TEST-BEAM').analysisStatus,'candidate-geometry-only');
  assert.equal(byId.get('TEST-BEAM').analysisMemberIds.length,1);
  assert.equal(byId.get('TEST-BEAM-L2').analysisStatus,'not-selected');
  assert.equal(byId.get('TEST-COLUMN-L2').analysisStatus,'not-selected');
  for(const id of ['TEST-WALL','TEST-SLAB','TEST-FOUNDATION'])assert.equal(byId.get(id).analysisStatus,'unsupported-or-excluded');
  assert.equal(map.missingEvidence.expectedBeamAxes,'not-provided');
  assert.equal(map.missingEvidence.explicitConnections,'not-provided');
  assert.equal(map.missingEvidence.supportDOFs,'not-provided');
  assert.ok(map.objects.every(o=>o.objectSHA256.length===64&&o.connectivityEvidence==='not-provided'&&o.supportEvidence==='not-provided'));
  assert.equal(map.engineeringApproved,false);assert.equal(map.readyForConstruction,false);
});

test('structural object map rejects stale or tampered preview and project revision',async()=>{
  const w=fixture(),p=await previewStructuralWorkflow(w);
  const tampered=structuredClone(p);tampered.unsupported=[];
  await assert.rejects(()=>buildStructuralObjectMap(w,tampered),/摘要不匹配/);
  const changed=structuredClone(w);changed.project.bim.elements[0].geometry.end[0]+=.25;
  await assert.rejects(()=>buildStructuralObjectMap(changed,p),/已变更/);
});

 
test('same-revision BIM object inventory and explicit floor connectivity share one immutable receiving receipt',async()=>{
  const w=fixture(),p=await previewStructuralWorkflow(w),map=await buildStructuralObjectMap(w,p);
  const [a,b]=p.geometryDraft.nodes;
  const auditInput={
    expectedPreviewSHA256:p.previewSHA256,expectedProjectSHA256:p.project.sha256,toleranceM:1e-9,
    groups:[
      {nodeId:'ROOT',position:a.position.slice(),endpointIds:[a.id],source:'公开合成显式节点映射'},
      {nodeId:'TIP',position:b.position.slice(),endpointIds:[b.id],source:'公开合成显式节点映射'}
    ],
    supports:[
      {nodeId:'ROOT',restraints:fixed.slice(),source:'公开合成显式固定端约束'},
      {nodeId:'TIP',restraints:free.slice(),source:'公开合成显式自由端约束'}
    ],
    expectedBeams:[]
  };
  const receipt=await buildStructuralObjectConnectivityReview(w,p,map,auditInput);
  assert.equal(receipt.project.sha256,p.project.sha256);
  assert.equal(receipt.previewSHA256,p.previewSHA256);
  assert.equal(receipt.objectMapSHA256,map.mapSHA256);
  assert.equal(receipt.connectivity.existingTopologyReviewClear,true);
  assert.equal(receipt.coverage.reviewedMembers,1);
  assert.equal(receipt.coverage.unresolvedDofs,0);
  assert.equal(receipt.engineeringApproved,false);
  assert.equal(receipt.readyForConstruction,false);
  const {reviewSHA256,...body}=receipt;assert.equal(reviewSHA256,await hashJSON(body));
  const altered=structuredClone(map);altered.objects[0].phase='existing';
  await assert.rejects(()=>buildStructuralObjectConnectivityReview(w,p,altered,auditInput),/摘要不匹配/);
  const changed=structuredClone(w);changed.project.bim.elements[0].geometry.end[0]+=.2;
  await assert.rejects(()=>buildStructuralObjectConnectivityReview(changed,p,map,auditInput),/已变更/);
});
