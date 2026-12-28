import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomFillSync} from 'node:crypto';
import {
  PROJECT_DOSSIER_FORMAT,PROJECT_DOSSIER_MAX_BYTES,PROJECT_DISCIPLINES,PROJECT_CONDITION_DEFINITIONS,
  createProjectDossier,normalizeProjectDossier,addProjectDocument,setProjectCondition,addProjectRequirement,
  addProjectStandard,addProjectDecision,addProjectReference,addProjectReview,updateProjectDossierInfo,
  updateProjectRequirement,updateProjectStandard,updateProjectDecision,updateProjectReference,
  analyzeProjectDossier,planProjectDisciplines,exportProjectDossier
} from '../dist/core/project-dossier.js';

const createdAt='2026-12-07T08:00:00.000Z';
const fresh=(options={})=>createProjectDossier({id:'project-test',name:'建筑师资料接入',brief:'已有 SketchUp 方案，需全专业 DWG 施工图。',createdAt,...options});
function document(id,role,originalName,content){const bytes=Buffer.from(content);return {id,role,originalName,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),mime:'application/octet-stream',source:'测试生成的文件字节，非真实项目',receivedAt:createdAt};}
const fileA=document('source-model','concept-model','existing-design.skp','fixture: this is not a real SKP model');
const fileB=document('source-brief','design-brief','brief.txt','fixture brief; real intake must supply source documents');
function sources(){return addProjectDocument(addProjectDocument(fresh(),fileA),fileB);}
const review=(taskId,options={})=>({taskId,kind:'input-check',outcome:'pass',reviewer:'测试责任人',evidence:['明确的本地测试记录，仅用于验证资料流程'],reviewedAt:createdAt,...options});

test('new dossier records all professional scope without creating source files or engineering results',()=>{
  const dossier=fresh(),report=analyzeProjectDossier(dossier);
  assert.equal(dossier.format,PROJECT_DOSSIER_FORMAT);
  assert.deepEqual(dossier.requiredDisciplines,PROJECT_DISCIPLINES.map(row=>row.id));
  assert.equal(report.summary.documents,0);
  assert.equal(report.inputRecordsComplete,false);
  assert.ok(report.missingInputs.some(row=>row.kind==='document'&&row.id==='concept-model'));
  assert.ok(report.missingInputs.some(row=>row.kind==='condition'&&row.id==='geotechnical-basis'));
  assert.ok(report.missingInputs.some(row=>row.kind==='requirement'&&row.id==='requirements-electrical'));
  assert.equal(report.engineeringApproved,false);assert.equal(report.readyForConstruction,false);
  assert.equal(report.planning.tasks.find(row=>row.id==='cad.dwg').capability.available,false);
  assert.equal(report.planning.tasks.find(row=>row.id==='structure.analysis').execution,'not-executed-by-this-module');
});

test('actual file metadata is preserved without claiming native SKP parsing or design completeness',()=>{
  const original=fresh(),withModel=addProjectDocument(original,fileA),withBoth=addProjectDocument(withModel,fileB);
  assert.equal(original.documents.length,0);assert.equal(withModel.documents.length,1);
  assert.equal(withBoth.documents[0].sha256,createHash('sha256').update('fixture: this is not a real SKP model').digest('hex'));
  assert.equal(withBoth.documents[0].originalName,'existing-design.skp');
  assert.equal(withBoth.sourceRevision,3);
  const report=analyzeProjectDossier(withBoth),inventory=report.documentInventory.find(row=>row.id==='concept-model');
  assert.equal(inventory.status,'metadata-recorded');assert.equal(inventory.contentVerified,false);
  assert.equal(report.planning.tasks.find(row=>row.id==='intake.inventory').status,'ready');
  assert.equal(report.planning.tasks.find(row=>row.id==='architecture.semantic-model').status,'blocked');
  assert.equal(report.planning.tasks.find(row=>row.id==='cad.dwg').status,'blocked');
});

test('confirmed false and zero remain explicit values; missing and unconfirmed inputs stay distinct',()=>{
  let dossier=setProjectCondition(fresh(),'budget-cap',{value:0,unit:'元',source:'甲方书面目标为零，需评估可行性',confirmedBy:'甲方',status:'confirmed'});
  dossier=setProjectCondition(dossier,'budget-include-tax',{value:false,source:'甲方计价范围',confirmedBy:'甲方',status:'confirmed'});
  dossier=setProjectCondition(dossier,'project-location',{value:'杭州',source:'草拟任务书',status:'unconfirmed'});
  const report=analyzeProjectDossier(dossier);
  assert.equal(report.conditions.find(row=>row.id==='budget-cap').entry.value,0);
  assert.equal(report.conditions.find(row=>row.id==='budget-cap').status,'confirmed');
  assert.equal(report.conditions.find(row=>row.id==='budget-include-tax').entry.value,false);
  assert.equal(report.conditions.find(row=>row.id==='budget-include-tax').status,'confirmed');
  assert.equal(report.conditions.find(row=>row.id==='project-location').status,'unconfirmed');
  assert.equal(report.conditions.find(row=>row.id==='geotechnical-basis').status,'missing');
  assert.throws(()=>setProjectCondition(dossier,'budget-cap',{value:'0',source:'任务书',confirmedBy:'甲方',status:'confirmed'}),/非负有限数/);
  assert.throws(()=>setProjectCondition(dossier,'budget-include-tax',{value:'false'}),/布尔/);
  assert.throws(()=>setProjectCondition(dossier,'project-location',{value:'杭州',status:'confirmed'}),/来源及确认人/);
  assert.throws(()=>setProjectCondition(dossier,'unknown-condition',{value:'x'}),/未知项目条件/);
});

test('requirement and standard records must bind known documents and explicit acceptance/edition evidence',()=>{
  let dossier=sources();
  assert.throws(()=>addProjectRequirement(dossier,{text:'暖通设计',source:'',disciplineIds:['hvac']}),/必须有来源/);
  assert.throws(()=>addProjectRequirement(dossier,{text:'暖通设计',source:'任务书',documentIds:['missing']}),/不存在的文件/);
  assert.throws(()=>addProjectRequirement(dossier,{text:'暖通设计',source:'任务书',status:'confirmed'}),/验收标准及确认人/);
  dossier=addProjectRequirement(dossier,{id:'r-hvac',text:'提供逐房间负荷及系统图',source:'任务书第 4 节',documentIds:['source-brief'],disciplineIds:['hvac'],acceptance:'计算书与系统图使用相同项目版本并经专业负责人复核',status:'confirmed',confirmedBy:'设计负责人'});
  assert.equal(dossier.requirements[0].documentIds[0],'source-brief');
  assert.throws(()=>addProjectStandard(dossier,{title:'某标准',applicability:'applicable'}),/版本、地区、日期、来源、理由及确认人/);
  dossier=addProjectStandard(dossier,{id:'s-hvac',title:'测试专用设计依据，不是真实规范',code:'FIXTURE-1',edition:'1',region:'测试区域',effectiveDate:'2026-01-01',source:'测试说明',disciplineIds:['hvac'],applicability:'applicable',confirmedBy:'测试人',rationale:'仅用于资料登记测试'});
  const report=analyzeProjectDossier(dossier);
  assert.ok(!report.missingInputs.some(row=>row.id==='standards-hvac'));
  assert.ok(report.missingInputs.some(row=>row.id==='standards-structure'));
  assert.equal(report.regulatoryComplianceChecked,false);
});

test('source edits invalidate earlier reviews while adding independent review records does not',()=>{
  let dossier=sources();
  dossier=addProjectReview(dossier,review('intake.inventory',{id:'review-inventory'}));
  const sourceRevision=dossier.sourceRevision;
  dossier=addProjectReview(dossier,review('intake.requirements',{id:'review-requirements'}));
  assert.equal(dossier.sourceRevision,sourceRevision);
  assert.equal(analyzeProjectDossier(dossier).summary.staleReviews,0);
  assert.equal(planProjectDisciplines(dossier).tasks.find(row=>row.id==='intake.requirements').status,'evidence-recorded');
  const unchanged=updateProjectDossierInfo(dossier,{name:dossier.name});
  assert.equal(unchanged.revision,dossier.revision);assert.equal(unchanged.sourceRevision,dossier.sourceRevision);
  const edited=updateProjectDossierInfo(dossier,{brief:'甲方变更层数及负荷条件'}),report=analyzeProjectDossier(edited);
  assert.equal(edited.sourceRevision,sourceRevision+1);assert.equal(report.summary.staleReviews,2);
  assert.ok(report.reviews.every(row=>row.status==='stale'));
  assert.equal(report.planning.tasks.find(row=>row.id==='intake.requirements').status,'blocked');
  assert.ok(report.planning.tasks.find(row=>row.id==='intake.requirements').blockers.some(row=>row.kind==='dependency'));
  assert.throws(()=>addProjectReview(edited,review('intake.inventory',{sourceRevision:edited.sourceRevision+1})),/范围内/);
  assert.throws(()=>addProjectReview(edited,review('intake.inventory',{evidence:[]})),/必须有证据/);
});

test('later negative review supersedes a current pass; recorded pass never hides remaining blockers',()=>{
  let dossier=addProjectReview(sources(),review('intake.inventory'));
  dossier=addProjectReview(dossier,review('intake.inventory',{outcome:'fail',evidence:['发现图纸单位与任务书不一致']}));
  const plan=planProjectDisciplines(dossier);
  assert.equal(plan.tasks.find(row=>row.id==='intake.inventory').status,'needs-rework');
  assert.ok(plan.tasks.find(row=>row.id==='intake.requirements').blockers.some(row=>row.id==='intake.inventory'));
  dossier=addProjectReview(dossier,review('cad.dwg',{kind:'drawing-check'}));
  const task=planProjectDisciplines(dossier).tasks.find(row=>row.id==='cad.dwg');
  assert.equal(task.status,'blocked');assert.equal(task.capability.available,false);
  assert.equal(task.review.outcome,'pass');
  const corrected=addProjectReview(dossier,review('intake.inventory'));
  const resumed=planProjectDisciplines(corrected).tasks.find(row=>row.id==='cad.dwg');
  assert.equal(resumed.status,'evidence-recorded');
  assert.equal(resumed.review.id,task.review.id);
  assert.ok(resumed.blockers.some(row=>row.kind==='dependency'));
  assert.equal(resumed.engineeringApproved,false);
  assert.ok(task.blockers.some(row=>row.kind==='capability'));
  assert.ok(task.blockers.some(row=>row.kind==='dependency'));
  assert.equal(task.review.identityVerified,false);assert.equal(task.review.evidenceIndependentlyVerified,false);
  assert.equal(planProjectDisciplines(dossier).readyForConstruction,false);
});

test('reference comparisons retain unknowns and material gaps even with a high confidence label',()=>{
  let dossier=addProjectReference(fresh(),{id:'case-a',title:'待核对案例',source:'建筑师提供案例名称',confidence:'high',confidenceReason:'熟悉该项目，但尚未提供图纸',applicability:'partial',rationale:'用途类似',gaps:['尚无结构计算书']});
  let reference=analyzeProjectDossier(dossier).references[0];
  assert.equal(reference.assessmentStatus,'incomplete');
  assert.ok(reference.recordedGaps.includes('尚无结构计算书'));
  assert.ok(reference.recordedGaps.some(row=>row.includes('建成依据')));
  assert.equal(reference.engineeringTransferApproved,false);
  assert.throws(()=>addProjectReference(dossier,{title:'案例',comparisons:[{aspect:'structure',match:'similar'}]}),/证据与来源/);
  dossier=addProjectReference(dossier,{id:'case-b',title:'有资料的测试案例',source:'测试案例档案',builtStatus:'evidence-recorded',completionEvidence:'测试档案里的竣工记录，不是真实项目',applicability:'partial',rationale:'逐项比较并保留差异',confidence:'medium',confidenceReason:'只依据测试档案',comparisons:['use','scale','climate','structure','systems','budget','standards'].map(aspect=>({aspect,match:aspect==='climate'?'different':'similar',evidence:'测试对比项 '+aspect,source:'测试文件 '+aspect})),gaps:[]});
  reference=analyzeProjectDossier(dossier).references.find(row=>row.id==='case-b');
  assert.equal(reference.assessmentStatus,'recorded');
  assert.equal(reference.comparisons.find(row=>row.aspect==='climate').match,'different');
  assert.equal(reference.engineeringTransferApproved,false);
});

test('several complementary built references can cover the request without inventing missing facts in either case',()=>{
  const add=(dossier,id,aspects)=>addProjectReference(dossier,{id,title:'测试案例 '+id,source:'测试档案',builtStatus:'evidence-recorded',completionEvidence:'测试建成记录',applicability:'partial',rationale:'只用有证据的维度',confidence:'medium',confidenceReason:'测试来源范围',comparisons:aspects.map(aspect=>({aspect,match:'similar',evidence:'测试对比值',source:'测试条目'}))});
  let dossier=add(fresh(),'case-architecture',['use','scale','climate','standards']);
  let report=analyzeProjectDossier(dossier);assert.equal(report.referenceCoverage.status,'incomplete');
  assert.ok(report.referenceCoverage.missingAspects.includes('structure'));
  dossier=add(dossier,'case-engineering',['structure','systems','budget']);report=analyzeProjectDossier(dossier);
  assert.equal(report.referenceCoverage.status,'recorded');assert.deepEqual(report.referenceCoverage.missingAspects,[]);
  assert.ok(report.references.every(row=>row.assessmentStatus==='partial'));
  assert.ok(report.references.every(row=>row.recordedGaps.length>0));
  assert.equal(report.readyForConstruction,false);
  dossier=updateProjectReference(dossier,'case-engineering',{gaps:['预算数据缺少计价时点']});
  assert.equal(analyzeProjectDossier(dossier).referenceCoverage.status,'incomplete');
});

test('unresolved assumptions and decisions are visible and cannot supply missing engineering conditions',()=>{
  let dossier=addProjectDecision(fresh(),{id:'assumption-a',title:'可能采用框架体系',value:'框架',disciplineIds:['structure']});
  let report=analyzeProjectDossier(dossier);
  assert.ok(report.missingInputs.some(row=>row.kind==='decision'&&row.id==='assumption-a'));
  assert.equal(report.conditions.find(row=>row.id==='structural-system').status,'missing');
  assert.throws(()=>addProjectDecision(dossier,{title:'已选框架',status:'accepted',value:'框架'}),/来源、理由与责任人/);
  dossier=addProjectDecision(dossier,{id:'decision-b',title:'决定保留地下空间待地勘',value:false,status:'accepted',source:'委托会议记录',decidedBy:'委托方',rationale:'先补地勘再设计',disciplineIds:['structure']});
  report=analyzeProjectDossier(dossier);
  assert.equal(report.decisions.find(row=>row.id==='decision-b').value,false);
  assert.equal(report.conditions.find(row=>row.id==='geotechnical-basis').status,'missing');
});

test('captured records can be confirmed in place without duplicate blockers, preserving identity and invalidating reviews',()=>{
  let dossier=addProjectRequirement(sources(),{id:'r-confirm',text:'建筑平立剖与节点',source:'任务书',disciplineIds:['architecture']});
  dossier=addProjectStandard(dossier,{id:'s-confirm',title:'测试依据',disciplineIds:['architecture']});
  dossier=addProjectDecision(dossier,{id:'d-confirm',title:'结构体系待定',disciplineIds:['structure']});
  dossier=addProjectReference(dossier,{id:'ref-confirm',title:'候选案例'});
  dossier=addProjectReview(dossier,review('intake.inventory'));
  const before=dossier;
  dossier=updateProjectRequirement(dossier,'r-confirm',{status:'confirmed',acceptance:'审查图纸目录及节点覆盖',confirmedBy:'建筑负责人'});
  assert.equal(before.requirements[0].status,'captured');assert.equal(dossier.requirements.length,1);
  assert.equal(analyzeProjectDossier(dossier).summary.staleReviews,1);
  assert.ok(!analyzeProjectDossier(dossier).missingInputs.some(row=>row.id==='requirements-architecture'));
  dossier=updateProjectStandard(dossier,'s-confirm',{edition:'测试版',region:'测试地',effectiveDate:'2026-01-01',source:'测试来源',applicability:'applicable',confirmedBy:'复核人',rationale:'仅验证数据流程'});
  dossier=updateProjectDecision(dossier,'d-confirm',{status:'accepted',value:'先完成地勘',source:'会议记录',decidedBy:'负责人',rationale:'已明确下一步'});
  dossier=updateProjectReference(dossier,'ref-confirm',{source:'测试案例记录',builtStatus:'evidence-recorded',completionEvidence:'已登记测试竣工记录'});
  assert.equal(dossier.standards.length,1);assert.equal(dossier.decisions.length,1);assert.equal(dossier.references.length,1);
  assert.ok(!analyzeProjectDossier(dossier).missingInputs.some(row=>row.id==='d-confirm'));
  assert.throws(()=>updateProjectRequirement(dossier,'r-confirm',{id:'changed'}),/不能修改记录 ID/);
  assert.throws(()=>updateProjectRequirement(dossier,'missing',{text:'test'}),/不存在/);
  assert.throws(()=>updateProjectStandard(dossier,'s-confirm',{compliant:true}),/未知或危险字段/);
  const unchanged=updateProjectDecision(dossier,'d-confirm',{status:'accepted'});assert.equal(unchanged.sourceRevision,dossier.sourceRevision);
});

test('full professional plan is acyclic and narrowed scope does not silently delete design dependencies',()=>{
  const plan=planProjectDisciplines(fresh()),byId=new Map(plan.tasks.map(row=>[row.id,row])),visited=new Set(),active=new Set();
  function visit(id){assert.ok(!active.has(id),'cyclic dependency '+id);if(visited.has(id))return;active.add(id);for(const dependency of byId.get(id).dependencies){assert.ok(byId.has(dependency));visit(dependency);}active.delete(id);visited.add(id);}
  for(const row of plan.tasks)visit(row.id);
  assert.equal(visited.size,plan.tasks.length);
  for(const id of ['site.design','structure.members','hvac.loads','plumbing.demand','fire.systems','electrical.systems','intelligent.systems','cost.budget','cad.roundtrip','review.acceptance'])assert.ok(byId.has(id),id);
  assert.ok(byId.get('cad.dwg').deliverables.some(row=>row.includes('DWG')));
  const narrow=planProjectDisciplines(fresh({requiredDisciplines:['cad']}));
  assert.ok(narrow.tasks.find(row=>row.id==='coordination.model').blockers.some(row=>row.kind==='scope-dependency'));
  assert.equal(narrow.readyForConstruction,false);
});

test('export/import round trip keeps complete original metadata, requirements and review provenance',()=>{
  let dossier=sources();dossier=addProjectRequirement(dossier,{id:'r-1',text:'完整 DWG 交付',source:'委托原文',documentIds:['source-brief'],disciplineIds:['cad']});dossier=addProjectReview(dossier,review('intake.inventory',{documentIds:['source-model','source-brief']}));
  const text=exportProjectDossier(dossier),restored=normalizeProjectDossier(JSON.parse(text));
  assert.deepEqual(restored,dossier);assert.ok(text.endsWith('\n'));
  assert.equal(restored.documents[0].bytes,fileA.bytes);
  assert.equal(restored.reviews[0].documentIds.length,2);
  assert.equal(analyzeProjectDossier(restored).readyForConstruction,false);
});

test('untrusted JSON, oversized records, invalid dates and conflicting digests are rejected atomically',()=>{
  const original=sources();
  assert.throws(()=>normalizeProjectDossier({...original,schemaVersion:999}),/版本不支持/);
  assert.throws(()=>normalizeProjectDossier({...original,engineeringApproved:true}),/未知或危险字段/);
  assert.throws(()=>normalizeProjectDossier(JSON.parse('{"__proto__":{"polluted":true}}')),/危险字段/);
  assert.equal({}.polluted,undefined);
  assert.throws(()=>addProjectDocument(original,{...fileA,id:'duplicate-hash',bytes:fileA.bytes+1}),/字节数冲突/);
  assert.throws(()=>addProjectDocument(original,{...fileA,id:'bad-path',originalName:'../secret.skp'}),/不含路径/);
  assert.throws(()=>addProjectDocument(original,{...fileA,id:'bad-hash',sha256:'not-a-hash'}),/SHA-256/);
  assert.throws(()=>addProjectDocument(original,{...fileA,id:'bad-bytes',bytes:NaN}),/非有限数/);
  assert.throws(()=>normalizeProjectDossier({...original,createdAt:'2026-02-30T00:00:00.000Z'}),/日期无效/);
  assert.throws(()=>updateProjectDossierInfo(original,{brief:'x'.repeat(PROJECT_DOSSIER_MAX_BYTES+1)}),/2 MiB/);
  const cyclic={};cyclic.self=cyclic;assert.throws(()=>createProjectDossier(cyclic),/循环引用/);
  const accessor={};Object.defineProperty(accessor,'name',{enumerable:true,get(){throw new Error('accessor must not execute');}});assert.throws(()=>createProjectDossier(accessor),/访问器/);
  const arrayAccessor=[];Object.defineProperty(arrayAccessor,0,{enumerable:true,get(){throw new Error('array accessor must not execute');}});assert.throws(()=>normalizeProjectDossier({...original,documents:arrayAccessor}),/访问器/);
  const pollutedArray=[];Object.defineProperty(pollutedArray,'__proto__',{value:{polluted:true}});assert.throws(()=>normalizeProjectDossier({...original,documents:pollutedArray}),/危险字段/);
  assert.equal(original.documents.length,2);
});

test('an empty attachment does not meet input requirements and runtime lacks randomUUID without crashing',()=>{
  const empty=document('empty-model','concept-model','empty.skp',''),report=analyzeProjectDossier(addProjectDocument(fresh(),empty));
  assert.equal(report.documentInventory.find(row=>row.id==='concept-model').status,'empty-files');
  assert.ok(report.missingInputs.some(row=>row.id==='concept-model'));
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'crypto');
  try {Object.defineProperty(globalThis,'crypto',{configurable:true,value:{getRandomValues:bytes=>randomFillSync(bytes)}});const one=createProjectDossier({name:'兼容性 A'}),two=createProjectDossier({name:'兼容性 B'});assert.notEqual(one.id,two.id);assert.equal(one.engineeringApproved,undefined);}
  finally {if(descriptor)Object.defineProperty(globalThis,'crypto',descriptor);else delete globalThis.crypto;}
});

test('all required conditions have stable distinct IDs, declared professional scope and safe value types',()=>{
  assert.equal(new Set(PROJECT_CONDITION_DEFINITIONS.map(row=>row.id)).size,PROJECT_CONDITION_DEFINITIONS.length);
  const dossier=fresh(),report=analyzeProjectDossier(dossier);
  assert.equal(report.conditions.length,PROJECT_CONDITION_DEFINITIONS.length);
  assert.ok(report.conditions.every(row=>row.status==='missing'));
});

test('review citations retain original PDF identity and reject a mixed source or invalid physical page',()=>{
  const original=document('source-pdf','other','drawing.pdf','test-pdf-identity'),p=addProjectDocument(fresh(),original);
  const pdfCitation={documentId:original.id,sha256:original.sha256,page:2,quote:'Louver area'};
  const record={taskId:'energy.analysis',kind:'drawing-check',outcome:'needs-information',reviewer:'QA',documentIds:[original.id],evidence:['Scope review'],pdfCitation};
  const reviewed=addProjectReview(p,record);
  assert.deepEqual(normalizeProjectDossier(reviewed).reviews[0].pdfCitation,pdfCitation);
  const markup={...pdfCitation,annotationId:'261R'};
  assert.deepEqual(normalizeProjectDossier(addProjectReview(p,{...record,pdfCitation:markup})).reviews[0].pdfCitation,markup);
  const region={...pdfCitation,region:[15,20,35,60]};
  assert.deepEqual(normalizeProjectDossier(addProjectReview(p,{...record,pdfCitation:region})).reviews[0].pdfCitation,region);
  for(const bad of [{region:region.region,annotationId:'261R'},{region:[-1,0,10,20]},{sha256:'1'.repeat(64)},{documentId:'unrelated'},{page:0},{quote:''},{annotationId:''},{annotationId:'a/b'}]){
    assert.throws(()=>addProjectReview(p,{...record,pdfCitation:{...pdfCitation,...bad}}));
  }
  assert.throws(()=>addProjectReview(p,{...record,documentIds:[]}));
  const {pdfCitation:unused,...legacy}=record;
  assert.equal(Object.hasOwn(addProjectReview(p,legacy).reviews[0],'pdfCitation'),false);
});

test('scenario evidence stays local to its task, scope and source revision across receiving',()=>{
  const task='intake.inventory',dependent='intake.requirements';
  const find=(dossier,taskId)=>planProjectDisciplines(dossier).tasks.find(row=>row.id===taskId);
  let dossier=addProjectReview(sources(),review(task,{id:'a-ok',scenarioId:'CASE-A'}));
  assert.equal(find(dossier,task).review,null);
  assert.ok(find(dossier,dependent).blockers.some(b=>b.id===task));
  dossier=addProjectReview(dossier,review(task,{id:'whole'}));
  dossier=addProjectReview(dossier,review(task,{id:'a-open',scenarioId:'CASE-A',outcome:'fail'}));
  dossier=addProjectReview(dossier,review(task,{id:'b-open',scenarioId:'CASE-B',outcome:'needs-information'}));
  dossier=addProjectReview(dossier,review(task,{id:'whole-repeat'}));
  dossier=addProjectReview(dossier,review(dependent,{id:'dependent-whole'}));
  assert.equal(find(dossier,dependent).status,'blocked');
  assert.ok(find(dossier,'intake.reference').blockers.some(b=>b.id===dependent));
  assert.equal(find(dossier,task).status,'needs-rework');
  assert.deepEqual(find(dossier,task).blockers.filter(b=>b.kind==='scenario-review').map(b=>b.id),['a-open','b-open']);
  assert.ok(find(dossier,dependent).blockers.some(b=>b.id===task));
  dossier=addProjectReview(dossier,review(task,{id:'a-closed',scenarioId:'CASE-A'}));
  assert.equal(find(dossier,task).status,'blocked');
  dossier=addProjectReview(dossier,review(task,{id:'b-closed',scenarioId:'CASE-B'}));
  assert.equal(find(dossier,task).status,'evidence-recorded');
  assert.equal(find(dossier,task).review.id,'whole-repeat');
  assert.ok(!find(dossier,dependent).blockers.some(b=>b.id===task));
  dossier=updateProjectDossierInfo(dossier,{brief:'新的任务书'});
  const restored=normalizeProjectDossier(JSON.parse(exportProjectDossier(dossier)));
  const groups=analyzeProjectDossier(restored).reviewScenarios;
  assert.deepEqual(groups.map(g=>[g.id,g.reviews.map(r=>r.id)]),[['CASE-A',['a-ok','a-open','a-closed']],['CASE-B',['b-open','b-closed']]]);
  assert.ok(groups.every(g=>g.reviews.every(r=>!r.current)));
  assert.equal(find(restored,task).review,null);
  assert.throws(()=>addProjectReview(restored,review(task,{scenarioId:'../../bad'})),/场景编号/);
  assert.equal(analyzeProjectDossier(sources()).reviewScenarios,undefined);
});
