import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBuildingProject,normalizeBuildingProject,buildingProjectKey} from '../dist/core/building-project.js';
import {createBimDemoProject,listBimObjects} from '../dist/core/bim-model.js';
import {createEngineeringDemo,applyEngineeringCommands} from '../dist/core/bim-engineering.js';
import {measureBimQuantities} from '../dist/core/bim-measurement.js';
import {readBCFArchive} from '../dist/core/bim-exchange.js';
import {CONSTRUCTION_DISCIPLINES,createConstructionContext,analyzeConstructionWorkflow,createConstructionPackage,normalizeConstructionBudget,calculateConstructionBudget,exportConstructionBudgetCSV} from '../dist/core/construction-workflow.js';

const time={createdAt:'2026-12-07T12:00:00.000Z'};
const line=(extra={})=>({id:'COST-A',name:'明确的测试清单',discipline:'architecture',objectIds:[],unit:'项',quantitySource:'manual',quantity:2,unitRate:100,currency:'CNY',kind:'other',factor:1,priceSource:'测试用显式报价；非实际市场价格',priceDate:'2026-12-07',measurementBasis:'测试用人工确认数量',...extra});
const budget=(extra={})=>({currency:'CNY',limit:500,stage:'drawing-budget',scope:'测试清单完整范围，不含项目其他费用',scopeDeclaredComplete:true,items:[line()],...extra});
const required={requiredDisciplines:['architecture']};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const changed=input=>{const project=structuredClone(input);project.revision++;project.brief.intent+=' 修订';return normalizeBuildingProject(project);};

test('empty inputs remain a draft with all professional capabilities explicitly missing',()=>{
  const project=createBuildingProject(),before=structuredClone(project),context=createConstructionContext(project),report=analyzeConstructionWorkflow(project,context,time);
  assert.deepEqual(project,before);
  assert.equal(report.engineeringApproved,false);
  assert.equal(report.summary.readyForConstruction,false);
  assert.equal(report.regulatoryComplianceChecked,false);
  assert.equal(report.budget.totalCost,null);
  assert.equal(report.budget.status,'incomplete');
  assert.equal(report.disciplines.filter(row=>row.required).length,8);
  assert.ok(report.disciplines.every(row=>row.missing.length>0));
  assert.ok(report.pendingItems.some(row=>row.id==='standards-missing'));
  assert.ok(report.pendingItems.some(row=>row.id==='scope-structure'));
  assert.equal(report.engineering.structure.status,'not-configured');
  assert.ok(report.drawings.sheets.every(row=>row.svg.includes('<svg')&&row.dxf.includes('SECTION')));
  assert.deepEqual(CONSTRUCTION_DISCIPLINES.map(row=>row.id),['architecture','structure','hvac','electrical','low-voltage','fire','plumbing','general']);
});

test('budget passes a declared complete priced scope independently of engineering approval',()=>{
  const project=createBuildingProject(),context=createConstructionContext(project,{...required,budget:budget()}),report=analyzeConstructionWorkflow(project,context,time);
  assert.equal(report.budget.status,'within-budget');
  assert.equal(report.budget.knownCost,200);
  assert.equal(report.budget.totalCost,200);
  assert.equal(report.budget.remaining,300);
  assert.equal(report.summary.readyForConstruction,false);
  assert.equal(report.regulatoryComplianceChecked,false);
  assert.ok(report.pendingItems.some(item=>item.status==='unsupported'));
  assert.equal(report.budget.regulatoryComplianceChecked,false);
});

test('missing prices and provenance never become a complete zero-cost budget',()=>{
  const project=createBuildingProject();
  for(const extra of [{unitRate:null},{priceSource:''},{priceDate:null},{measurementBasis:''},{quantity:null}]){
    const result=calculateConstructionBudget(project,budget({items:[line(extra)]}),required);
    assert.equal(result.complete,false);
    assert.equal(result.totalCost,null);
    assert.equal(result.remaining,null);
    assert.equal(result.status,'incomplete');
  }
  const unpriced=calculateConstructionBudget(project,budget({items:[line({unitRate:null})]}),required);
  assert.equal(unpriced.rows[0].cost,null);
  assert.equal(unpriced.knownCost,0);
  assert.ok(unpriced.missing.some(row=>row.code==='unit-rate-unknown'));
  const exported=exportConstructionBudgetCSV(unpriced);
  assert.ok(exported.includes('"incomplete"'));
  assert.ok(exported.includes('尚未提供单价'));
  const [header,first]=exported.trimEnd().split('\r\n');
  assert.ok(header.endsWith('"项目编号","模型修订","模型版本键"'));
  assert.ok(first.endsWith([unpriced.projectId,unpriced.projectRevision,unpriced.projectKey].map(v=>'"'+v+'"').join(',')));
});

test('scope omissions and absent professional budgets remain unknown',()=>{
  const project=createBuildingProject();
  const missing=calculateConstructionBudget(project,budget(),{requiredDisciplines:['architecture','structure']});
  assert.equal(missing.totalCost,null);
  assert.ok(missing.missing.some(row=>row.code==='discipline-cost-missing'&&row.discipline==='structure'));
  assert.equal(missing.byDiscipline.find(row=>row.id==='structure').totalCost,null);
  assert.equal(calculateConstructionBudget(project,budget({scopeDeclaredComplete:false}),required).status,'incomplete');
  assert.equal(calculateConstructionBudget(project,budget({scope:''}),required).status,'incomplete');
  assert.equal(calculateConstructionBudget(project,budget({items:[]}),required).status,'incomplete');
});

test('zero limits and known overruns retain their meaning while unknown costs stay visible',()=>{
  const project=createBuildingProject();
  const zero=calculateConstructionBudget(project,budget({limit:0}),required);
  assert.equal(zero.status,'over-budget');
  assert.equal(zero.knownOverrun,200);
  const unknown=calculateConstructionBudget(project,budget({limit:150,items:[line(),line({id:'COST-B',unitRate:null})]}),required);
  assert.equal(unknown.status,'over-budget');
  assert.equal(unknown.complete,false);
  assert.equal(unknown.totalCost,null);
  assert.equal(unknown.knownOverrun,50);
  assert.equal(calculateConstructionBudget(project,budget({limit:null}),required).status,'no-limit');
});

test('currencies stay separate and are not silently combined against one limit',()=>{
  const project=createBuildingProject(),result=calculateConstructionBudget(project,budget({items:[line(),line({id:'USD-COST',currency:'USD',quantity:1,unitRate:1000})]}),required);
  assert.equal(result.status,'incomplete');
  assert.equal(result.knownCost,200);
  assert.equal(result.totalCost,null);
  assert.deepEqual(result.totals.map(row=>[row.currency,row.knownCost]),[['CNY',200],['USD',1000]]);
  assert.ok(result.missing.some(row=>row.code==='currency-mismatch'));
});

test('manual quantities and budget completeness become stale on a project change',()=>{
  const project=createBuildingProject(),context=createConstructionContext(project,{...required,budget:budget()}),next=changed(project);
  const report=analyzeConstructionWorkflow(next,context,time);
  assert.equal(report.association.status,'stale');
  assert.equal(report.budget.rows[0].status,'stale');
  assert.equal(report.budget.rows[0].cost,null);
  assert.equal(report.budget.totalCost,null);
  assert.ok(report.budget.missing.some(row=>row.code==='budget-scope-stale'));
  assert.ok(report.pendingItems.some(row=>row.id==='context-association'&&row.status==='stale'));
  assert.equal(context.budget.items[0].sourceProjectKey,buildingProjectKey(project));
});

test('automatic geometry is recomputed but an old scope declaration is not auto-approved',()=>{
  const project=createBuildingProject(),wall=project.walls[0],context=createConstructionContext(project,{...required,budget:budget({limit:1e9,items:[line({objectIds:[wall.id],quantitySource:'netVolume',quantity:null,unit:'m³',measurementBasis:'逐构件原始净体积，不含交接扣减'})]})});
  const result=calculateConstructionBudget(project,context.budget,required),next=changed(project),after=calculateConstructionBudget(next,context.budget,required);
  assert.equal(result.status,'within-budget');
  assert.equal(result.rows[0].baseQuantity,listBimObjects(project).find(row=>row.id===wall.id).quantities.netVolume);
  assert.equal(after.rows[0].status,'priced');
  assert.equal(after.complete,false);
  assert.equal(after.totalCost,null);
  assert.ok(after.missing.some(row=>row.code==='budget-scope-stale'));
});

test('quantity units and missing object references prevent false priced totals',()=>{
  const project=createBuildingProject();
  const badUnit=calculateConstructionBudget(project,budget({items:[line({objectIds:[project.walls[0].id],quantitySource:'length',unit:'m³'})]}),required);
  assert.equal(badUnit.rows[0].cost,null);
  assert.ok(badUnit.missing.some(row=>row.code==='quantity-unit-mismatch'));
  const missing=calculateConstructionBudget(project,budget({items:[line({objectIds:['NOT-PRESENT'],quantitySource:'netVolume',unit:'m³'})]}),required);
  assert.equal(missing.rows[0].cost,null);
  assert.ok(missing.missing.some(row=>row.code==='missing-objects'));
});

test('existing lifecycle items are imported without inventing source dates or manual quantity confirmations',()=>{
  let project=createBimDemoProject();
  project=applyEngineeringCommands(project,[{op:'replace-all',value:createEngineeringDemo(project)}]);
  const normalized=normalizeConstructionBudget({},project),result=calculateConstructionBudget(project,normalized);
  assert.ok(normalized.items.length>0);
  assert.ok(normalized.items.every(row=>row.priceSource===''&&row.priceDate===null&&row.sourceProjectKey===null));
  assert.equal(result.status,'incomplete');
  assert.equal(result.totalCost,null);
});

test('recorded conditions, norms and human decisions retain version and provenance requirements',()=>{
  const project=createBuildingProject(),context=createConstructionContext(project,{
    ...required,
    conditions:[{id:'source-dimensions',name:'尺寸确认',discipline:'architecture',value:'测试确认',source:'标注草图',status:'confirmed',confirmedBy:'测试设计师'}],
    standards:[{id:'RULE-A',title:'项目测试规则',version:'test-v1',region:'测试项目',source:'明确测试来源',applicability:'applicable',confirmedBy:'测试设计师'}],
    decisions:[{id:'DEC-A',title:'局部构造选择',discipline:'architecture',status:'resolved',note:'测试选择依据',decidedBy:'测试设计师'}]
  });
  let report=analyzeConstructionWorkflow(project,context,time);
  for(const identifier of ['condition-source-dimensions','standard-RULE-A','decision-DEC-A'])assert.equal(report.checks.find(row=>row.id===identifier).status,'pass');
  assert.equal(report.regulatoryComplianceChecked,false);
  report=analyzeConstructionWorkflow(changed(project),context,time);
  for(const identifier of ['condition-source-dimensions','standard-RULE-A','decision-DEC-A'])assert.equal(report.checks.find(row=>row.id===identifier).status,'stale');
});

test('actual frame and network results preserve their limited scope, failure and stale states',()=>{
  let project=createBimDemoProject();
  project=applyEngineeringCommands(project,[{op:'replace-all',value:createEngineeringDemo(project)}]);
  const original=analyzeConstructionWorkflow(project,{},time);
  assert.equal(original.engineering.structure.converged,true);
  assert.equal(original.engineering.mep.converged,true);
  assert.match(original.engineering.structure.scope,/2D.*no.*reinforcement/);
  assert.equal(original.summary.readyForConstruction,false);
  const stale=structuredClone(project),beam=stale.bim.elements.find(row=>row.category==='beam');
  beam.geometry.end[0]+=.2;stale.revision++;
  const changedReport=analyzeConstructionWorkflow(normalizeBuildingProject(stale),{},time);
  assert.equal(changedReport.engineering.structure.status,'stale');
  assert.equal(changedReport.checks.find(row=>row.id==='analysis-structure').status,'stale');
  const invalid=structuredClone(project);invalid.bim.engineering.mep.nodes.forEach(node=>node.pressure=null);invalid.revision++;
  const invalidReport=analyzeConstructionWorkflow(normalizeBuildingProject(invalid),{},time);
  assert.equal(invalidReport.engineering.mep.status,'invalid');
  assert.equal(invalidReport.checks.find(row=>row.id==='analysis-mep').status,'fail');
});

test('project deduction requires a current intact confirmed measurement and reports unsupported quantities',()=>{
  const project=createBuildingProject(),wallId=project.walls[0].id,input=budget({limit:1e9,measurementMode:'project-deduction',items:[line({objectIds:[wallId],quantitySource:'netVolume',unit:'m³',quantity:null,measurementBasis:'测试优先扣减规则'})]});
  const measurement=measureBimQuantities(project,{rule:{id:'TEST',name:'测试项目规则',source:'测试来源',basis:'测试构件优先规则',confirmed:true}});
  const result=calculateConstructionBudget(project,input,{...required,measurement});
  assert.equal(result.complete,true);
  assert.equal(result.rows[0].baseQuantity,measurement.rows.find(row=>row.id===wallId).measuredNetVolume);
  const wrongUnit=structuredClone(input);wrongUnit.items[0].unit='kg';
  assert.equal(calculateConstructionBudget(project,wrongUnit,{...required,measurement}).rows[0].cost,null);
  const corrupted=structuredClone(measurement);corrupted.rows[0].measuredNetVolume+=1;
  const rejected=calculateConstructionBudget(project,input,{...required,measurement:corrupted});
  assert.equal(rejected.rows[0].cost,null);
  assert.ok(rejected.missing.some(row=>row.code==='measurement-invalid'));
  const stale=calculateConstructionBudget(changed(project),input,{...required,measurement});
  assert.equal(stale.rows[0].cost,null);
  const unconfirmed=measureBimQuantities(project);
  assert.equal(calculateConstructionBudget(project,input,{...required,measurement:unconfirmed}).complete,false);
});

test('context and budget validators reject unknown approval flags, malformed dates and duplicate rows',()=>{
  const project=createBuildingProject();
  assert.throws(()=>createConstructionContext(project,{engineeringApproved:true}),/未知字段/);
  assert.throws(()=>createConstructionContext(project,{projectId:'OTHER'}),/其他项目/);
  assert.throws(()=>normalizeConstructionBudget(budget({items:[line({priceDate:'2026-02-30'})]}),project),/日期/);
  assert.throws(()=>normalizeConstructionBudget(budget({limit:-1}),project),/非负/);
  assert.throws(()=>normalizeConstructionBudget(budget({items:[line(),line()]}),project),/重复/);
  assert.throws(()=>normalizeConstructionBudget(budget({items:[line({unitRate:NaN})]}),project),/有限/);
  assert.throws(()=>createConstructionContext(project,{requiredDisciplines:['structure','structure']}),/重复/);
  const unbound=createConstructionContext(project,{sourceProjectKey:null,...required,budget:budget()});
  assert.equal(unbound.budget.sourceProjectKey,null);
  assert.equal(analyzeConstructionWorkflow(project,unbound,time).budget.complete,false);
});

test('one ZIP binds source, drawings, computations, budget and unresolved issues to the same revision',async()=>{
  const project=createBuildingProject(),context=createConstructionContext(project,{...required,budget:budget()}),result=await createConstructionPackage(project,context,time);
  assert.equal(result.manifest.projectRevision,project.revision);
  assert.equal(result.manifest.stage,'coordination-draft');
  assert.equal(result.manifest.readyForConstruction,false);
  assert.equal(result.manifest.budgetStatus,'within-budget');
  assert.equal(digest(result.bytes),result.zipSHA256);
  const entries=await readBCFArchive(result.bytes),decode=name=>new TextDecoder().decode(entries.get(name));
  for(const file of result.manifest.files){
    assert.ok(entries.has(file.name),file.name);
    assert.equal(entries.get(file.name).length,file.sizeBytes,file.name);
    assert.equal(digest(entries.get(file.name)),file.sha256,file.name);
    assert.equal(file.projectRevision,project.revision);
  }
  assert.equal(digest(entries.get('project.tensorarchitect-building.json')),result.manifest.projectSHA256);
  assert.equal(digest(entries.get('construction-context.json')),result.manifest.contextSHA256);
  assert.equal(JSON.parse(decode('engineering-report.json')).projectRevision,project.revision);
  assert.equal(JSON.parse(decode('budget.json')).projectRevision,project.revision);
  assert.equal(JSON.parse(decode('drawing-index.json')).revision,project.revision);
  assert.equal(JSON.parse(decode('construction-review.json')).summary.readyForConstruction,false);
  assert.ok(decode('pending-items.csv').includes('完整施工设计'));
  assert.ok(decode('model.ifc').includes('ISO-10303-21'));
  assert.ok(decode('drawing-book.html').includes('打印'));
});

test('a preset section outside a scoped model keeps its budget and other drawings available',async()=>{
  const {createBimProject,applyBimCommands}=await import('../dist/core/bim-model.js');
  const {emptyAuthoringData}=await import('../dist/core/bim-authoring.js');
  const {createBimDrawingSet}=await import('../dist/core/bim-drawings.js');
  let project=createBimProject({id:'scoped-beam'});
  project.spaces=[];project.walls=[];project.openings=[];project.program=[];project.levels=project.levels.slice(0,1);
  project.bim.authoring=emptyAuthoringData();project.bim.suppressedDerivedIds=['slab-L01'];
  project=applyBimCommands(project,[{op:'add',collection:'elements',value:{id:'beam-a',category:'beam',levelId:'L01',name:'beam',
    geometry:{kind:'segment',start:[0,0,.5],end:[8,0,.5],section:'rectangle',width:.25,height:1,wallThickness:0}}}]);
  const b=budget({items:[line({objectIds:['beam-a'],unit:'m³',quantity:null,quantitySource:'netVolume',unitRate:null})]});
  const report=analyzeConstructionWorkflow(project,{...required,budget:b});
  assert.equal(report.budget.rows[0].calculatedQuantity,2);assert.equal(report.budget.totalCost,null);
  assert.ok(report.drawings.sheets.length>0);assert.ok(report.drawings.index.omittedViews.some(view=>view.kind==='section'&&view.axis==='y'));
  assert.ok(report.checks.some(issue=>issue.id.startsWith('empty-drawing-')&&issue.status==='pending'));
  assert.ok(report.drawings.html.includes('未截取到实体'));
  assert.throws(()=>createBimDrawingSet(project),/没有可出图的实体/);
  assert.throws(()=>createBimDrawingSet(project,{allowEmptyViews:true,scale:0}));
});

// Two multi-storey scales use actual native quantities, not mock receipts.
for(const [floorCount,width,depth] of [[2,28,18],[4,36,24]])test(`explicit cross-discipline cost scope overlap isolates only conflicting rows (${floorCount} storeys)`,()=>{
  const p=createBuildingProject({floorCount,width,depth}),[w0,w1,w2]=p.walls;
  const make=(id,objectIds,extra={})=>line({id,objectIds,quantitySource:'netVolume',quantity:null,unit:'m3',kind:'material',scopeCode:'wall-body',measurementBasis:'native net wall volume',...extra});
  const a=make('A',[w0.id]),b=make('B',[w0.id],{discipline:'structure'}),c=make('C',[w2.id]);
  const read=(project,items)=>calculateConstructionBudget(project,budget({items,limit:null}),required);
  const single=read(p,[a,c]),duplicate=read(p,[a,b,c]);
  assert.equal(single.complete,true);assert.equal(duplicate.complete,false);assert.equal(duplicate.totalCost,null);
  assert.equal(duplicate.rows[0].cost,null);assert.equal(duplicate.rows[1].cost,null);
  assert.equal(duplicate.rows[2].cost,single.rows[1].cost);assert.equal(duplicate.knownCost,single.rows[1].cost);
  assert.equal(duplicate.missing.filter(r=>r.code==='overlapping-cost-scope').length,2);
  const grouped=read(p,[make('A',[w0.id,w1.id]),make('B',[w1.id]),c]);
  assert.deepEqual(grouped.rows.slice(0,2).map(r=>r.cost),[null,null]);assert.equal(grouped.rows[2].cost,single.rows[1].cost);
  const distinct=read(p,[a,make('B',[w0.id],{scopeCode:'wall-other'}),make('C',[w0.id],{kind:'labor'})]);
  assert.equal(distinct.complete,true);assert.equal(distinct.knownCost,3*single.rows[0].cost);
  const missing=read(p,[a,make('B',[w0.id],{unitRate:null}),c]);assert.equal(missing.rows[0].cost,null);assert.equal(missing.rows[1].cost,null);
  const next=structuredClone(p);next.revision++;next.walls[0].thickness-=.02;
  const revised=read(normalizeBuildingProject(next),[a,b,c]);assert.equal(revised.rows[2].cost,duplicate.rows[2].cost);
  assert.notEqual(revised.rows[0].baseQuantity,duplicate.rows[0].baseQuantity);assert.equal(revised.totalCost,null);
  const reverse=read(p,[c,b,a]);assert.equal(reverse.knownCost,duplicate.knownCost);
});

for(const [floorCount,width,depth] of [[2,30,20],[4,38,26]])test(`unresolved cross-discipline scope cannot produce a priced overlap (${floorCount} storeys)`,()=>{
  const p=createBuildingProject({floorCount,width,depth}),[w0,w1,w2]=p.walls;
  const make=(id,objectIds,extra={})=>line({id,objectIds,quantitySource:'netVolume',quantity:null,unit:'m3',kind:'material',scopeCode:'wall-body',measurementBasis:'native net wall volume',...extra});
  const a=make('A',[w0.id,w1.id]),b=make('B',[w1.id],{discipline:'structure',scopeCode:''}),c=make('C',[w2.id],{scopeCode:'independent'}),d=make('D',[w1.id],{kind:'labor',discipline:'structure',scopeCode:''});
  const read=(project,items)=>calculateConstructionBudget(project,budget({items,limit:null}),{requiredDisciplines:['architecture','structure']});
  const result=read(p,[a,b,c,d]);
  assert.equal(result.complete,false);assert.equal(result.totalCost,null);
  assert.deepEqual(result.rows.slice(0,2).map(r=>r.cost),[null,null]);
  assert.equal(result.missing.filter(r=>r.code==='unresolved-cost-scope').length,2);
  assert.equal(result.knownCost,result.rows[2].cost+result.rows[3].cost);
  assert.equal(result.rows[2].cost,100*listBimObjects(p).find(r=>r.id===w2.id).quantities.netVolume);
  const csv=exportConstructionBudgetCSV(result),header=csv.split('\r\n')[0];
  assert.ok(header.includes('"费用范围代码","清单来源版本键"'));assert.ok(csv.includes('"wall-body","'+result.rows[0].sourceProjectKey+'"'));
  const resolved=read(p,[a,{...b,scopeCode:'wall-other'},c,d]);assert.equal(resolved.complete,true);
  const knownDuplicate=read(p,[a,{...b,scopeCode:'wall-body'},c,d]);assert.equal(knownDuplicate.missing.filter(r=>r.code==='overlapping-cost-scope').length,2);
  const sameDiscipline=read(p,[a,{...b,discipline:'architecture'},c,d]);assert.ok(!sameDiscipline.missing.some(r=>r.code==='unresolved-cost-scope'));
  const bothUnscoped=read(p,[{...a,scopeCode:''},b,c,d]);assert.equal(bothUnscoped.missing.filter(r=>r.code==='unresolved-cost-scope').length,2);
  const missing=read(p,[a,{...b,unitRate:null},c,d]);assert.deepEqual(missing.rows.slice(0,2).map(r=>r.cost),[null,null]);assert.ok(missing.missing.some(r=>r.code==='unit-rate-unknown'));
  const reverse=read(p,[d,c,b,a]);assert.equal(reverse.knownCost,result.knownCost);
  const next=structuredClone(p);next.revision++;next.walls[1].thickness-=.02;const revised=read(normalizeBuildingProject(next),[a,b,c,d]);
  assert.notEqual(revised.rows[1].baseQuantity,result.rows[1].baseQuantity);assert.equal(revised.rows[2].cost,result.rows[2].cost);assert.equal(revised.totalCost,null);
  console.log(JSON.stringify({floorCount,objects:p.walls.length,ambiguous:result.rows.filter(r=>r.reasons.some(v=>v.code==='unresolved-cost-scope')).length,independentCost:result.rows[2].cost,quantityBefore:result.rows[1].baseQuantity,quantityAfter:revised.rows[1].baseQuantity,knownSubtotal:result.knownCost,total:result.totalCost}));
});
