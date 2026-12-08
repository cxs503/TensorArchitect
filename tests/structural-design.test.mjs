import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBimProject} from '../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../dist/core/building-project.js';
import {runFrame3DLoadCombinations} from '../dist/core/structural-frame3d.js';
import {buildStructuralModelFromBim,prepareExternalStructuralTask,importExternalStructuralResponse,designRectangularConcreteFlexure,listStructuralDesignTools,runStructuralDesignTool,createStructuralDesignExample} from '../dist/core/structural-design.js';

const sha=v=>createHash('sha256').update(v).digest('hex');
const near=(actual,expected,tolerance=1e-10)=>assert.ok(Math.abs(actual-expected)<=tolerance*Math.max(1,Math.abs(expected)),`${actual} != ${expected}`);
const fixed=[true,true,true,true,true,true],free=[false,false,false,false,false,false];
function fixture(){
  const p=createBimProject({id:'STRUCTURAL-BRIDGE-SYNTHETIC',name:'合成结构交换测试',floorCount:1,width:32,depth:24});
  const level=p.levels[0],building=p.buildings.find(b=>b.id===level.buildingId);
  const geometry={kind:'segment',start:[1,2,3],end:[5,2,3],section:'rectangle',width:.2,height:.1,wallThickness:0};
  p.bim.elements.push({id:'BIM-BEAM-1',name:'合成悬臂梁',category:'beam',levelId:level.id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'数值测试用',classification:null,properties:[],geometry});
  const project=normalizeBuildingProject(p),origin=[building.x,building.y,level.elevation],world=v=>v.map((x,i)=>x+origin[i]);
  return {project,modelId:'SYNTHETIC-ANALYSIS',name:'合成分析模型',basis:{source:'由明确几何构造的解析检验模型'},toleranceM:1e-9,nodes:[{id:'A',position:world(geometry.start),restraints:fixed},{id:'B',position:world(geometry.end),restraints:free}],memberAssignments:[{id:'M1',objectId:'BIM-BEAM-1',from:'A',to:'B',materialId:'MAT1',sectionId:'SEC1',localY:[0,1,0]}],materials:[{id:'MAT1',E:200e9,G:80e9,density:7850,source:'合成显式材料'}],sections:[{id:'SEC1',A:.02,Iy:2e-5,Iz:5e-5,J:1e-5,source:'合成分析截面；不代表实体截面认定'}],loadCases:[{id:'P',source:'合成轴力与双向弯曲、扭矩',nodalLoads:[{nodeId:'B',forces:[1000,-2000,3000],moments:[400,500,-600]}],memberLoads:[]},{id:'G',source:'合成自重',nodalLoads:[],memberLoads:[],gravity:{acceleration:[0,0,-9.81],source:'合成重力'}}],combinations:[{id:'C1',name:'明确系数测试',source:'合成系数',limitState:'other',factors:[{caseId:'P',factor:1.5},{caseId:'G',factor:1.2}]}],assumptions:[]};
}
const rc=()=>listStructuralDesignTools().find(t=>t.id==='structure.rc.rectangular-flexure').inputExample;
async function exchange(){
  const input=fixture(),built=await buildStructuralModelFromBim(input),prepared=await prepareExternalStructuralTask({project:input.project,model:built.results.model,requestedScopes:['static-frame'],solver:{name:'SYNTHETIC-EXTERNAL-TEST',version:'1'},taskId:'TASK1',toleranceM:1e-9,equilibriumRelativeTolerance:1e-8});
  const task=prepared.results.task,calculation=runFrame3DLoadCombinations(task.model),content=JSON.stringify({label:'合成传输测试记录，不证明外部求解器运行'}),digest=sha(content);
  const response={format:'tensorarchitect-structural-response',schemaVersion:1,taskId:task.taskId,taskSHA256:task.taskSHA256,projectSHA256:task.project.sha256,analysisSHA256:task.analysisSHA256,solver:task.solver,runId:'SYNTHETIC-RUN-1',executedAt:'2026-12-08T00:00:00Z',units:task.units,cases:[...calculation.loadCases,...calculation.combinations].map(c=>({id:c.selection.id,nodes:c.nodes.map(n=>({id:n.id,displacementM:n.displacement,rotationRad:n.rotation,reactionN:n.reactionForces,reactionNm:n.reactionMoments})),members:c.members.map(m=>({id:m.id,objectId:m.objectId,localEndForces:m.localEndForces}))})),scopeResults:[{scope:'static-frame',status:'completed',reportSha256:digest,summary:'合成静力交换验证'}],attachments:[{id:'REPORT1',name:'report.json',mediaType:'application/json',encoding:'utf-8',content,sha256:digest}]};
  return {project:input.project,task,response};
}

test('BIM builder maps explicit world segment axes and executes a real 3D frame',async()=>{
  const input=fixture(),before=structuredClone(input),r=await buildStructuralModelFromBim(input);
  assert.deepEqual(input,before);assert.equal(r.results.mapping.length,1);near(r.results.mapping[0].lengthM,4);near(r.results.mapping[0].axisDeviationM,0);
  assert.equal(r.results.verification.axisEndpointsVerified,true);assert.equal(r.results.verification.sectionPhysicalPropertiesVerified,false);
  assert.match(r.results.project.sha256,/^[a-f0-9]{64}$/);assert.equal(r.results.model.sourceModelHash,r.results.project.sha256);
  const result=runFrame3DLoadCombinations(r.results.model),tip=result.loadCases[0].nodes.find(n=>n.id==='B');near(tip.displacement[0],.000001);near(tip.displacement[1],-.004746666666666667);near(tip.displacement[2],.015);
  assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);assert.equal(r.diagrams[0].edges[0].from,'A');
});

test('builder detects wrong world origin, reversed axes and missing BIM IDs',async()=>{
  const input=fixture();input.nodes[0].position[0]-=1;await assert.rejects(()=>buildStructuralModelFromBim(input),e=>e.code==='geometry_mismatch');
  const reversed=fixture();[reversed.memberAssignments[0].from,reversed.memberAssignments[0].to]=['B','A'];const r=await buildStructuralModelFromBim(reversed);assert.equal(r.results.mapping[0].orientation,'reverse');
  const missing=fixture();missing.memberAssignments[0].objectId='NOT-THERE';await assert.rejects(()=>buildStructuralModelFromBim(missing),/不存在/);
});

test('rotated box columns use actual centroid coordinates rather than box corner',async()=>{
  const input=fixture(),p=input.project,l=p.levels[0],b=p.buildings[0],g={kind:'box',x:2,y:3,z:.5,width:.4,depth:.6,height:3,rotation:90};
  p.bim.elements[0].category='column';p.bim.elements[0].geometry=g;
  input.nodes[0].position=[b.x+1.7,b.y+3.2,l.elevation+.5];input.nodes[1].position=[b.x+1.7,b.y+3.2,l.elevation+3.5];input.memberAssignments[0].localY=[1,0,0];
  const r=await buildStructuralModelFromBim(input);assert.equal(r.results.mapping[0].method,'vertical-box-column-centroid');near(r.results.mapping[0].lengthM,3);
  input.nodes[0].position=[b.x+g.x,b.y+g.y,l.elevation+g.z];await assert.rejects(()=>buildStructuralModelFromBim(input),/轴线/);
});

test('box beam axes, deleted members, unknown material density and unused nodes are rejected',async()=>{
  const input=fixture();input.project.bim.elements[0].geometry={kind:'box',x:1,y:2,z:3,width:4,depth:.2,height:.1,rotation:0};await assert.rejects(()=>buildStructuralModelFromBim(input),/segment/);
  const deleted=fixture();deleted.project.bim.elements[0].phase='demolished';await assert.rejects(()=>buildStructuralModelFromBim(deleted),/segment/);
  const density=fixture();delete density.materials[0].density;await assert.rejects(()=>buildStructuralModelFromBim(density),/密度/);
  const unused=fixture();unused.nodes.push({id:'UNUSED',position:[1,1,1],restraints:fixed});await assert.rejects(()=>buildStructuralModelFromBim(unused),/未被任何杆件/);
});

test('unconnected coincident nodes are reported without silently welding the model',async()=>{
  const input=fixture(),original=input.project.bim.elements[0];input.project.bim.elements.push({...structuredClone(original),id:'BIM-BEAM-2',geometry:{...original.geometry,start:[5,2,3],end:[9,2,3]}});
  input.nodes.push({id:'C',position:[...input.nodes[1].position],restraints:free},{id:'D',position:input.nodes[1].position.map((v,i)=>v+(i===0?4:0)),restraints:fixed});input.memberAssignments.push({...input.memberAssignments[0],id:'M2',objectId:'BIM-BEAM-2',from:'C',to:'D'});
  const r=await buildStructuralModelFromBim(input);assert.equal(r.status,'requires-correction');assert.equal(r.results.model,null);assert.ok(r.issues.some(i=>i.id.startsWith('coincident-')&&i.severity==='error'));assert.equal(r.results.components.length,2);
});

test('unassigned frame objects and non-frame structural objects remain visible',async()=>{
  const input=fixture(),original=input.project.bim.elements[0];input.project.bim.elements.push({...structuredClone(original),id:'UNASSIGNED-BEAM'},{...structuredClone(original),id:'FLOOR-PLATE',category:'slab',geometry:{kind:'box',x:0,y:0,z:3,width:10,depth:10,height:.2,rotation:0}});const r=await buildStructuralModelFromBim(input);
  assert.deepEqual(r.results.coverage.unassignedObjectIds,['UNASSIGNED-BEAM']);assert.ok(r.results.coverage.unsupportedObjectIds.length>0);assert.equal(r.results.verification.completeStructuralSystemVerified,false);
});

test('structural request hashes are content based and bind all project changes',async()=>{
  const a=fixture(),b=structuredClone(a);b.project.name+=' changed';const first=await buildStructuralModelFromBim(a),second=await buildStructuralModelFromBim(b);assert.notEqual(first.results.project.sha256,second.results.project.sha256);assert.notEqual(first.results.analysisSHA256,second.results.analysisSHA256);
  const reordered=Object.fromEntries(Object.entries(a).reverse());assert.equal((await buildStructuralModelFromBim(reordered)).results.project.sha256,first.results.project.sha256);
});

test('external task has actual full-input SHA binding and no phantom software execution',async()=>{
  const data=await exchange();assert.match(data.task.taskSHA256,/^[a-f0-9]{64}$/);assert.equal(data.task.inputScope,'3d-prismatic-frame-explicit-static-loads');assert.equal(data.task.model.sourceModelHash,data.task.project.sha256);
  const output=await prepareExternalStructuralTask({project:data.project,model:data.task.model,requestedScopes:['modal','shell','static-frame'],solver:data.task.solver,taskId:'TASK2',toleranceM:0,equilibriumRelativeTolerance:1e-6});
  assert.equal(output.status,'awaiting-external');assert.equal(output.results.externalSolverExecuted,false);assert.equal(output.results.nativeSolverAdapterAvailable,false);assert.deepEqual(output.results.task.unsupportedInputScopes,['modal','shell']);
});

test('external import validates the actual attachment and all three static case balances',async()=>{
  const input=await exchange(),r=await importExternalStructuralResponse(input);assert.equal(r.status,'imported');assert.equal(r.results.verification.importChecksPassed,true);assert.equal(r.results.equilibrium.length,3);assert.ok(r.results.equilibrium.every(e=>e.passed));
  assert.equal(r.results.provenance.externalExecutionIndependentlyVerified,false);assert.equal(r.results.verification.memberConstitutiveEquationsVerified,false);assert.equal(r.regulatoryComplianceChecked,false);assert.equal(r.results.attachments[0].byteLength,Buffer.byteLength(input.response.attachments[0].content));
});

test('external result cannot be reused after model change even without incrementing revision',async()=>{
  const input=await exchange();input.project.bim.elements[0].geometry.end[0]+=.1;await assert.rejects(()=>importExternalStructuralResponse(input),e=>e.code==='stale_input');
  const version=await exchange();version.project.revision++;await assert.rejects(()=>importExternalStructuralResponse(version),e=>e.code==='stale_input');
});

test('external task tamper, wrong solver, task, units and unknown approval flags are rejected',async()=>{
  const mutations=[x=>{x.task.model.materials[0].E*=2;},x=>{x.response.solver={...x.response.solver,version:'2'};},x=>{x.response.taskId='OTHER';},x=>{x.response.units.force='kN';},x=>{x.response.engineeringApproved=true;}];
  for(const mutate of mutations){const input=await exchange();mutate(input);await assert.rejects(()=>importExternalStructuralResponse(input));}
});

test('external report must supply bytes matching the digest rather than a filename or assertion',async()=>{
  const changed=await exchange();changed.response.attachments[0].content+=' ';await assert.rejects(()=>importExternalStructuralResponse(changed),e=>e.code==='attachment_mismatch');
  const absent=await exchange();absent.response.attachments=[];await assert.rejects(()=>importExternalStructuralResponse(absent),/实际附件/);
  const traversal=await exchange();traversal.response.attachments[0].name='../report.json';await assert.rejects(()=>importExternalStructuralResponse(traversal),/文件名/);
  const malformed=await exchange();malformed.response.attachments[0].content='{bad';malformed.response.attachments[0].sha256=sha('{bad');malformed.response.scopeResults[0].reportSha256=sha('{bad');await assert.rejects(()=>importExternalStructuralResponse(malformed),/JSON 附件/);
});

test('external static case, node and member coverage cannot be omitted or relabelled',async()=>{
  for(const mutate of [x=>x.response.cases.pop(),x=>x.response.cases[0].nodes.pop(),x=>{x.response.cases[0].nodes[0].id='UNKNOWN';},x=>{x.response.cases[0].members[0].objectId='BIM-OTHER';},x=>{x.response.cases[0].members[0].localEndForces[0]=Infinity;}]){
    const input=await exchange();mutate(input);await assert.rejects(()=>importExternalStructuralResponse(input));
  }
});

test('unbalanced external results are retained as correction-needed without a passing result',async()=>{
  const input=await exchange();input.response.cases[0].nodes[0].reactionN[2]+=10000;const r=await importExternalStructuralResponse(input);
  assert.equal(r.status,'requires-correction');assert.equal(r.results.verification.importChecksPassed,false);assert.equal(r.results.verification.staticGlobalEquilibriumPassed,false);assert.ok(r.issues.some(i=>i.id==='equilibrium-P'&&i.severity==='error'));
});

test('non-static report import remains an unverified scope and never manufactures static results',async()=>{
  const input=await exchange(),prepared=await prepareExternalStructuralTask({project:input.project,model:input.task.model,requestedScopes:['modal'],solver:input.task.solver,taskId:'MODAL1',toleranceM:0,equilibriumRelativeTolerance:1e-8});input.task=prepared.results.task;
  for(const [key,value] of Object.entries({taskId:input.task.taskId,taskSHA256:input.task.taskSHA256,projectSHA256:input.task.project.sha256,analysisSHA256:input.task.analysisSHA256}))input.response[key]=value;
  input.response.cases=[];input.response.scopeResults[0].scope='modal';const r=await importExternalStructuralResponse(input);assert.equal(r.status,'imported');assert.ok(r.issues.some(i=>i.id==='unverified-scope-modal'));assert.equal(r.results.verification.staticGlobalEquilibriumPassed,false);
  input.response.cases=(await exchange()).response.cases;await assert.rejects(()=>importExternalStructuralResponse(input),/未完成静力/);
});

test('RC independent equilibrium case recovers 400 mm², 40 mm block and 30.4 kNm capacity',()=>{
  const input=rc(),diameter=Math.sqrt(800/Math.PI);input.section={widthMm:200,heightMm:450,coverMm:50-10-diameter/2,stirrupDiameterMm:10,minClearSpacingMm:20,minClearToDiameterFactor:1,source:'构造解析 x=40 mm、d=400 mm'};
  input.material={fcDesignMPa:10,fyDesignMPa:200,alpha1:1,xiLimit:.5,rhoMin:.002,minimumRatioBasis:'gross',source:'独立平衡算例'};input.momentDesignKNm=30.4;input.bars={diametersMm:[diameter],minCount:2,maxCount:2,provided:{diameterMm:diameter,count:2},source:'As = 400 mm² 的合成圆钢面积'};
  const r=designRectangularConcreteFlexure(input),s=r.results.selected;near(s.effectiveDepthMm,400);near(s.steelAreaMm2,400);near(s.requiredSteelAreaMm2,400);near(s.compressionBlockMm,40);near(s.capacityKNm,30.4);assert.equal(s.passed,true);assert.equal(r.status,'calculated');
  const zero=structuredClone(input);zero.momentDesignKNm=0;near(designRectangularConcreteFlexure(zero).results.selected.requiredSteelAreaMm2,180);
});

test('RC real candidate selection, provided reinforcement and mirrored top/bottom coordinates',()=>{
  const input=rc(),r=designRectangularConcreteFlexure(input);assert.equal(r.status,'calculated');assert.ok(r.results.recommended.passed);assert.equal(r.results.selected.count,4);assert.equal(r.results.selected.diameterMm,20);assert.equal(r.results.candidateCount,35);assert.equal(r.results.barPositions.length,4);
  for(const point of r.results.barPositions)near(point.yMm,43);const top=structuredClone(input);top.tensionFace='top';const result=designRectangularConcreteFlexure(top);for(const point of result.results.barPositions)near(point.yMm,457);
  assert.equal(r.results.coefficientApplicabilityVerified,false);assert.ok(r.results.missingDesignChecks.includes('anchorage-and-laps'));
});

test('RC overreinforcement never reports an invalid yielded-steel capacity as acceptable',()=>{
  const input=rc();input.material.xiLimit=.05;const r=designRectangularConcreteFlexure(input);assert.equal(r.status,'requires-correction');assert.equal(r.results.provided.capacityKNm,null);assert.equal(r.results.provided.compressionDepthPassed,false);assert.equal(r.results.provided.passed,false);
  input.momentDesignKNm=1e6;const tooMuch=designRectangularConcreteFlexure(input);assert.equal(tooMuch.results.recommended,null);assert.ok(tooMuch.results.candidates.every(c=>c.requiredSteelAreaMm2===null));
});

test('RC detailing and minimum steel failures remain distinct from capacity',()=>{
  const input=rc();input.section.minClearSpacingMm=100;let r=designRectangularConcreteFlexure(input);assert.equal(r.results.provided.layoutFits,false);assert.equal(r.results.barPositions.length,0);
  const minimum=rc();minimum.material.rhoMin=.03;minimum.momentDesignKNm=0;r=designRectangularConcreteFlexure(minimum);assert.equal(r.results.provided.minimumSteelPassed,false);
  const effective=rc();effective.material.minimumRatioBasis='effective';r=designRectangularConcreteFlexure(effective);near(r.results.provided.minimumSteelAreaMm2,274.2);
});

test('RC strict units and explicit coefficients do not default into plausible design values',()=>{
  for(const mutate of [x=>{delete x.material.alpha1;},x=>{x.units.length='m';},x=>{x.momentDesignKNm=-1;},x=>{x.section.coverMm=300;},x=>{x.material.xiLimit=1;},x=>{x.bars.provided.count=2.5;},x=>{x.bars.diametersMm=[20,20];}]){const input=rc();mutate(input);assert.throws(()=>designRectangularConcreteFlexure(input));}
});

test('RC invalid effective depths remain finite and a valid provided option may be outside the candidate catalogue',()=>{
  const small=rc();small.section={...small.section,widthMm:10,heightMm:10,coverMm:0,stirrupDiameterMm:0};small.bars.diametersMm=[20,100];small.bars.provided=null;small.momentDesignKNm=0;const r=designRectangularConcreteFlexure(small);
  assert.equal(r.status,'requires-correction');assert.ok(r.results.candidates.every(c=>c.capacityKNm===null&&c.xi===null&&c.requiredSteelAreaMm2===null));assert.doesNotMatch(JSON.stringify(r),/NaN|Infinity/);
  const outside=rc();outside.bars.diametersMm=[100];const provided=designRectangularConcreteFlexure(outside);assert.equal(provided.results.recommended,null);assert.equal(provided.results.provided.passed,true);assert.equal(provided.status,'calculated');
});

test('all structural tools reject accessors, sparse arrays, nonfinite input and prototype tricks without executing them',async()=>{
  const input=rc();let called=false;Object.defineProperty(input.section,'widthMm',{get(){called=true;return 300;},enumerable:true});assert.throws(()=>designRectangularConcreteFlexure(input),/访问器/);assert.equal(called,false);
  const sparse=rc();sparse.bars.diametersMm=new Array(2);assert.throws(()=>designRectangularConcreteFlexure(sparse),/稀疏/);
  const pollute=rc();Object.defineProperty(pollute,'__proto__',{value:{bad:true},enumerable:true});assert.throws(()=>designRectangularConcreteFlexure(pollute),/原型/);
  const cycle=rc();cycle.section.source=cycle;assert.throws(()=>designRectangularConcreteFlexure(cycle),/无循环/);
  const nonfinite=fixture();nonfinite.nodes[0].position[0]=NaN;await assert.rejects(()=>buildStructuralModelFromBim(nonfinite),/有限/);
});

test('descriptor dispatch returns fresh copies and runs the same real RC function',async()=>{
  const descriptors=listStructuralDesignTools();assert.equal(descriptors.length,4);assert.ok(descriptors.every(t=>t.discipline==='structure'&&t.requiredFields.length));
  descriptors[3].inputExample.material.fcDesignMPa=0;assert.notEqual(listStructuralDesignTools()[3].inputExample.material.fcDesignMPa,0);
  const direct=designRectangularConcreteFlexure(rc()),dispatched=await runStructuralDesignTool('structure.rc.rectangular-flexure',rc());assert.deepEqual(dispatched,direct);
  await assert.rejects(()=>runStructuralDesignTool('structure.unsupported',{}),/未知/);
});

test('public explicit one-column one-beam chain agrees with independent combined cantilever and axial shortening',async()=>{
  const example=createStructuralDesignExample(),built=await buildStructuralModelFromBim(example.builderInput),calculated=runFrame3DLoadCombinations(built.results.model,example.frameOptions),result=calculated.loadCases.find(c=>c.selection.id==='P'),tip=result.nodes.find(n=>n.id==='N3');
  assert.equal(built.results.mapping.length,2);assert.equal(calculated.converged,true);tip.displacement.forEach((v,i)=>near(v,example.analyticCheck.displacementM[i]));tip.rotation.forEach((v,i)=>near(v,example.analyticCheck.rotationRad[i]));
  const task=await prepareExternalStructuralTask({project:example.project,model:built.results.model,...example.externalRequestSettings});assert.equal(task.status,'awaiting-external');assert.equal(example.externalSolverExecuted,false);
  assert.equal(listStructuralDesignTools()[0].inputPathUnits['materials.*.E'],'Pa');assert.equal(listStructuralDesignTools()[2].inputPathUnits.response,'structural-external-response');
});
