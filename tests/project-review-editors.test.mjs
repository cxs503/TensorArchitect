import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROJECT_REFERENCE_ASPECTS,createProjectDossier,addProjectStandard,addProjectReference,addProjectDecision,
  addProjectReview,analyzeProjectDossier,updateProjectDossierInfo,updateProjectReference,
} from '../dist/core/project-dossier.js';
import {renderProjectReviewEditors,readProjectReviewEditorForm,installProjectReviewEditors} from '../dist/project-review-editors.js';

const fresh=()=>createProjectDossier({id:'editor-project',name:'记录编辑测试',createdAt:'2026-12-07T00:00:00.000Z'});
function fixture(){let dossier=addProjectStandard(fresh(),{id:'standard-a',title:'待核对依据',source:'测试出处',disciplineIds:['architecture']});dossier=addProjectReference(dossier,{id:'reference-a',title:'待核对项目',source:'测试项目目录'});return addProjectDecision(dossier,{id:'decision-a',title:'是否采用某方案',value:null,source:'测试会议',disciplineIds:['architecture']});}

// Minimal delegated-DOM test harness. Browser rendering is verified by the page workflow separately.
function form(kind,dossier,record,overrides={},checked={}){
  const raw={source:record.source,title:record.title};
  if(kind==='standard')for(const key of ['code','edition','region','effectiveDate','applicability','confirmedBy','rationale'])raw[key]=record[key];
  if(kind==='decision')Object.assign(raw,{valueType:record.value===null?'empty':typeof record.value==='number'?'number':typeof record.value==='boolean'?'boolean':'text',value:record.value===null?'':String(record.value),status:record.status,decidedBy:record.decidedBy,rationale:record.rationale});
  if(kind==='reference'){
    for(const key of ['builtStatus','completionEvidence','confidence','confidenceReason','applicability','rationale'])raw[key]=record[key];raw.gaps=record.gaps.join('\n');
    for(const aspect of PROJECT_REFERENCE_ASPECTS){const row=record.comparisons.find(item=>item.aspect===aspect.id);raw['comparison-'+aspect.id+'-match']=row?.match??'unknown';raw['comparison-'+aspect.id+'-evidence']=row?.evidence??'';raw['comparison-'+aspect.id+'-source']=row?.source??'';}
  }
  Object.assign(raw,overrides);const controls=Object.fromEntries(Object.entries(raw).map(([key,value])=>[key,{value:String(value??'')}])) ;
  const boxes={disciplineIds:record.disciplineIds,documentIds:record.documentIds,...checked};
  const result={dataset:{projectEditor:kind,recordId:record.id,projectId:dossier.id,sourceRevision:String(dossier.sourceRevision)},containerId:kind+'-list',elements:{namedItem:name=>controls[name]},querySelectorAll(selector){const match=/^\[name="([A-Za-z]+)"\]:checked$/.exec(selector);return (boxes[match?.[1]]??[]).map(value=>({value}));},closest(){return result;}};
  return result;
}
function dom(){
  const containers=Object.fromEntries(['standard','reference','decision'].map(kind=>[kind+'-list',{listeners:new Set(),contains(form){return form.containerId===kind+'-list';},addEventListener(type,listener){assert.equal(type,'submit');this.listeners.add(listener);},removeEventListener(type,listener){this.listeners.delete(listener);},async submit(form){let prevented=0;const event={target:{closest:()=>form},preventDefault(){prevented++;}};await Promise.all([...this.listeners].map(listener=>listener(event)));return prevented;}}]));
  return {containers,getElementById:id=>containers[id]};
}

test('renderers escape titles, source text and textarea contents without activating source URLs',()=>{
  let dossier=addProjectStandard(fresh(),{id:'unsafe-standard',title:'<img src=x onerror="alert(1)">',source:'javascript:alert(1)',rationale:'</textarea><script>alert(2)</script>'});
  dossier=addProjectReference(dossier,{id:'unsafe-reference',title:'案例 <script>x</script>',source:'https://example.invalid/" onfocus="x',gaps:['<img src=x onerror=x>']});
  dossier=addProjectDecision(dossier,{id:'unsafe-decision',title:'决策 " data-x="x',value:'</textarea><script>x</script>',source:'<b>原文</b>'});
  const html=renderProjectReviewEditors(dossier);
  for(const section of Object.values(html)){assert.ok(!section.includes('<script>'));assert.ok(!section.includes('<img src='));assert.ok(!section.includes('href='));assert.ok(section.includes('<details'));}
  assert.ok(html.standardsHTML.includes('&lt;img'));assert.ok(html.standardsHTML.includes('&lt;/textarea&gt;'));
  assert.ok(html.referencesHTML.includes('&lt;script&gt;'));
  assert.ok(html.decisionsHTML.includes('&quot;'));
});

test('empty records stay unconfirmed and all reference dimensions have editable evidence controls',()=>{
  const dossier=fixture(),html=renderProjectReviewEditors(dossier,analyzeProjectDossier(dossier));
  assert.match(html.standardsHTML,/name="applicability"><option value="unconfirmed" selected/);
  assert.match(html.decisionsHTML,/name="status"><option value="proposed" selected/);
  assert.match(html.decisionsHTML,/option value="empty" selected/);
  assert.match(html.referencesHTML,/name="builtStatus"><option value="unverified" selected/);
  assert.match(html.referencesHTML,/name="confidence"><option value="unassessed" selected/);
  for(const aspect of PROJECT_REFERENCE_ASPECTS)for(const suffix of ['match','evidence','source'])assert.ok(html.referencesHTML.includes('name="comparison-'+aspect.id+'-'+suffix+'"'));
  assert.ok(html.standardsHTML.includes('data-project-id="editor-project"'));
  assert.ok(html.standardsHTML.includes('data-source-revision="'+dossier.sourceRevision+'"'));
  assert.ok(html.standardsHTML.includes('name="confirmedBy"'));
  assert.ok(html.decisionsHTML.includes('name="decidedBy"'));
});

test('decision form preserves false, zero and unknown instead of coercing empty values to zero',()=>{
  const dossier=fixture(),row=dossier.decisions[0];
  assert.equal(readProjectReviewEditorForm(form('decision',dossier,row,{valueType:'boolean',value:'false'}),'decision').value,false);
  assert.equal(readProjectReviewEditorForm(form('decision',dossier,row,{valueType:'number',value:'0'}),'decision').value,0);
  assert.equal(readProjectReviewEditorForm(form('decision',dossier,row,{valueType:'empty',value:'未确认的旧值'}),'decision').value,null);
  assert.throws(()=>readProjectReviewEditorForm(form('decision',dossier,row,{valueType:'number',value:''}),'decision'),/有限数值/);
  assert.throws(()=>readProjectReviewEditorForm(form('decision',dossier,row,{valueType:'number',value:'Infinity'}),'decision'),/有限数值/);
  assert.throws(()=>readProjectReviewEditorForm(form('decision',dossier,row,{valueType:'boolean',value:'否'}),'decision'),/true 或 false/);
});

test('unchanged reference form does not populate fabricated comparisons or invalidate reviews',()=>{
  let dossier=fixture();dossier=addProjectReview(dossier,{taskId:'intake.inventory',outcome:'pass',reviewer:'测试人',evidence:['测试记录']});
  const changes=readProjectReviewEditorForm(form('reference',dossier,dossier.references[0]),'reference');
  assert.deepEqual(changes.comparisons,[]);assert.deepEqual(changes.gaps,[]);
  const same=updateProjectReference(dossier,'reference-a',changes);
  assert.equal(same.sourceRevision,dossier.sourceRevision);assert.equal(same.revision,dossier.revision);
  assert.equal(analyzeProjectDossier(same).summary.staleReviews,0);
});

test('delegated standard confirmation atomically updates the existing record and its current blockers',async()=>{
  let dossier=fixture();dossier=addProjectReview(dossier,{taskId:'intake.inventory',outcome:'pass',reviewer:'测试人',evidence:['合成复核记录']});
  let state={id:dossier.id,dossier,storageRevision:3,files:[],calculations:[]};const original=state,documentRoot=dom(),saves=[];
  const cleanup=installProjectReviewEditors({documentRoot,getState:()=>state,save:async(next,message)=>{saves.push({next,message});state={...next,storageRevision:4};}});
  const submitted=form('standard',dossier,dossier.standards[0],{edition:'测试版 1',region:'测试区域',effectiveDate:'2026-01-01',applicability:'applicable',rationale:'仅验证编辑流程',confirmedBy:'测试负责人'});
  assert.equal(await documentRoot.containers['standard-list'].submit(submitted),1);
  assert.equal(saves.length,1);assert.equal(state.dossier.standards.length,1);
  assert.equal(state.dossier.standards[0].applicability,'applicable');assert.equal(original.dossier.standards[0].applicability,'unconfirmed');
  assert.equal(saves[0].next.storageRevision,3);assert.equal(saves[0].next.files,original.files);
  const report=analyzeProjectDossier(state.dossier);assert.ok(!report.missingInputs.some(row=>row.id==='standards-architecture'));
  assert.equal(report.summary.staleReviews,1);assert.equal(report.engineeringApproved,false);
  cleanup();assert.equal(documentRoot.containers['standard-list'].listeners.size,0);
});

test('invalid confirmation does not save or erase in-progress source inputs',async()=>{
  const dossier=fixture(),state={id:dossier.id,dossier,storageRevision:1};const documentRoot=dom();let saves=0;
  const cleanup=installProjectReviewEditors({documentRoot,getState:()=>state,save:async()=>{saves++;}});
  const submitted=form('standard',dossier,dossier.standards[0],{applicability:'applicable',confirmedBy:'还没补齐版本',source:'保留用户正在填写的来源'});
  await assert.rejects(documentRoot.containers['standard-list'].submit(submitted),/版本、地区、日期、来源、理由及确认人/);
  assert.equal(saves,0);assert.equal(state.dossier.standards[0].applicability,'unconfirmed');
  assert.equal(submitted.elements.namedItem('source').value,'保留用户正在填写的来源');cleanup();
});

test('failed persistence leaves current state and typed changes available for recovery',async()=>{
  const dossier=fixture(),state={id:dossier.id,dossier,storageRevision:7};const documentRoot=dom();let attempts=0;
  const cleanup=installProjectReviewEditors({documentRoot,getState:()=>state,save:async()=>{attempts++;throw new Error('存储修订冲突');}});
  const submitted=form('decision',dossier,dossier.decisions[0],{valueType:'boolean',value:'false',status:'accepted',decidedBy:'负责人',rationale:'本轮确认不采用'});
  await assert.rejects(documentRoot.containers['decision-list'].submit(submitted),/存储修订冲突/);
  assert.equal(attempts,1);assert.equal(state.dossier.decisions[0].status,'proposed');
  assert.equal(submitted.elements.namedItem('value').value,'false');cleanup();
});

test('stale source forms and a different active project cannot update an existing record',async()=>{
  const dossier=fixture();let state={id:dossier.id,dossier,storageRevision:1};const documentRoot=dom();let saves=0;
  const cleanup=installProjectReviewEditors({documentRoot,getState:()=>state,save:async()=>{saves++;}});
  const submitted=form('decision',dossier,dossier.decisions[0]);
  state={...state,dossier:updateProjectDossierInfo(dossier,{brief:'来源条件有变化'})};
  await assert.rejects(documentRoot.containers['decision-list'].submit(submitted),/来源版本已变化/);
  state={...state,dossier:{...dossier,id:'different-project'}};
  await assert.rejects(documentRoot.containers['decision-list'].submit(submitted),/来源版本已变化/);
  assert.equal(saves,0);cleanup();
});

test('reference edit records supported comparisons and explicit gaps without silently filling unknown dimensions',async()=>{
  const dossier=fixture();let state={id:dossier.id,dossier,storageRevision:1};const documentRoot=dom();
  const cleanup=installProjectReviewEditors({documentRoot,getState:()=>state,save:async next=>{state=next;}});
  const submitted=form('reference',dossier,dossier.references[0],{builtStatus:'evidence-recorded',completionEvidence:'测试竣工记录',confidence:'medium',confidenceReason:'仅有部分直接资料',applicability:'partial',rationale:'仅比较明确维度','comparison-use-match':'similar','comparison-use-evidence':'用途一致','comparison-use-source':'测试任务书','comparison-climate-match':'different','comparison-climate-evidence':'气候不同，需要本项目重新计算','comparison-climate-source':'测试项目地区记录',gaps:'结构计算书\n工程预算\n'});
  await documentRoot.containers['reference-list'].submit(submitted);
  assert.equal(state.dossier.references.length,1);assert.equal(state.dossier.references[0].comparisons.length,2);
  assert.deepEqual(state.dossier.references[0].gaps,['结构计算书','工程预算']);
  const report=analyzeProjectDossier(state.dossier);assert.equal(report.referenceCoverage.status,'incomplete');
  assert.ok(report.references[0].recordedGaps.includes('结构计算书'));assert.equal(report.readyForConstruction,false);cleanup();
});

test('reinstalling delegated editors removes old listeners and wrong-container submissions are ignored',async()=>{
  const dossier=fixture();let state={id:dossier.id,dossier,storageRevision:1},saves=0;const documentRoot=dom();
  const options={documentRoot,getState:()=>state,save:async next=>{state=next;saves++;}};
  const first=installProjectReviewEditors(options),second=installProjectReviewEditors(options);
  assert.ok(Object.values(documentRoot.containers).every(container=>container.listeners.size===1));
  first();assert.equal(documentRoot.containers['decision-list'].listeners.size,1);
  const submitted=form('decision',dossier,dossier.decisions[0],{valueType:'number',value:'0'});
  assert.equal(await documentRoot.containers['standard-list'].submit(submitted),0);
  assert.equal(saves,0);
  await documentRoot.containers['decision-list'].submit(submitted);assert.equal(saves,1);
  second();assert.ok(Object.values(documentRoot.containers).every(container=>container.listeners.size===0));
});
