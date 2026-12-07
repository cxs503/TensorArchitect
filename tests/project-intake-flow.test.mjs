import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createProjectDossier,addProjectDocument,addProjectRequirement,addProjectReview,setProjectCondition,setActiveProjectModel,normalizeProjectDossier,updateProjectDossierInfo,analyzeProjectDossier} from '../dist/core/project-dossier.js';
import {prepareIntakeFile} from '../dist/core/project-intake-storage.js';
import {extractBriefRequirements} from '../dist/core/project-documents.js';
import {listDesignCalculators} from '../dist/core/design-calculations.js';
import {projectSourceBinding,sameProjectSource,assertProjectSourceBinding,emptyDesignCalculationInputs,updateProjectConditionInput,updateProjectRequirementInput,receiveProjectFiles} from '../dist/core/project-intake-flow.js';

const fresh=id=>({dossier:createProjectDossier({id:id??'flow-project',name:'接入流程合成测试'}),files:[],calculations:[],exchange:null,cad:null,storageRevision:0});
const exchangeText=readFileSync(new URL('../examples/sketchup-exchange/courtyard-reference.json',import.meta.url),'utf8');

test('reattaching exchange JSON after metadata-only import restores geometry and binds the actual original record',async()=>{
  const source=new File([exchangeText],'original-model.json',{type:'application/json'}),prepared=await prepareIntakeFile(source,{role:'concept-model'});
  let initial=fresh();initial.dossier=addProjectDocument(initial.dossier,{...prepared.metadata,id:'original-model-document'});
  initial.dossier=setActiveProjectModel(initial.dossier,'original-model-document');
  const sourceRevision=initial.dossier.sourceRevision;
  const restored=await receiveProjectFiles(initial,[source],{role:'concept-model'});
  assert.equal(initial.files.length,0);assert.equal(initial.exchange,null);
  assert.equal(restored.state.dossier.documents.length,1);assert.equal(restored.state.files.length,1);
  assert.equal(restored.state.files[0].documentId,'original-model-document');
  assert.ok(restored.state.exchange.objects.length>0);assert.equal(restored.state.dossier.activeModelDocumentId,'original-model-document');
  assert.equal(restored.state.dossier.sourceRevision,sourceRevision);assert.equal(restored.modelChanged,true);
});

test('hash-named archive source reattaches by unique digest and role while preserving original filename',async()=>{
  const source=new File([exchangeText],'architect-design.json'),prepared=await prepareIntakeFile(source,{role:'concept-model'});
  const initial=fresh();initial.dossier=addProjectDocument(initial.dossier,{...prepared.metadata,id:'doc-a'});
  const archived=new File([exchangeText],'001-'+prepared.metadata.sha256.slice(0,16)+'.json');
  const restored=await receiveProjectFiles(initial,[archived],{role:'concept-model'});
  assert.equal(restored.state.dossier.documents.length,1);assert.equal(restored.state.dossier.documents[0].originalName,'architect-design.json');
  assert.equal(restored.state.files[0].documentId,'doc-a');assert.ok(restored.state.exchange);
  const ambiguous=structuredClone(initial);ambiguous.dossier=addProjectDocument(ambiguous.dossier,{...prepared.metadata,id:'doc-b',originalName:'another-original.json'});
  await assert.rejects(receiveProjectFiles(ambiguous,[archived],{role:'concept-model'}),/相同内容对应多条/);
  assert.equal(ambiguous.files.length,0);
});

test('selecting a different registered model invalidates prior reviews, but reattaching the same source is a no-op',async()=>{
  const a=new File([exchangeText],'model-a.json');const changed=JSON.parse(exchangeText);changed.name='第二个独立合成参考模型';const b=new File([JSON.stringify(changed)],'model-b.json');
  let {state}=await receiveProjectFiles(fresh(),[a,b],{role:'concept-model'});
  const bId=state.dossier.documents[1].id;assert.equal(state.dossier.activeModelDocumentId,bId);
  state.dossier=addProjectReview(state.dossier,{taskId:'intake.inventory',outcome:'pass',reviewer:'测试人',evidence:['合成来源记录']});
  const oldRevision=state.dossier.sourceRevision;
  const selected=await receiveProjectFiles(state,[a],{role:'concept-model'});
  assert.equal(selected.state.dossier.documents.length,2);assert.equal(selected.state.dossier.activeModelDocumentId,state.dossier.documents[0].id);
  assert.equal(selected.state.dossier.sourceRevision,oldRevision+1);assert.equal(analyzeProjectDossier(selected.state.dossier).summary.staleReviews,1);
  const same=await receiveProjectFiles(selected.state,[a],{role:'concept-model'});assert.equal(same.state.dossier.sourceRevision,oldRevision+1);
  assert.throws(()=>setActiveProjectModel(same.state.dossier,'missing-document'),/不存在的来源文件/);
  const legacy={...fresh().dossier};delete legacy.activeModelDocumentId;assert.equal(normalizeProjectDossier(legacy).activeModelDocumentId,null);
});

test('repeated task-book attachment does not duplicate extracted brief text',async()=>{
  const file=new File(['项目用途：社区阅览室。\n设备条件：等待确认。'],'brief.txt',{type:'text/plain'});
  const first=await receiveProjectFiles(fresh(),[file],{role:'design-brief'}),second=await receiveProjectFiles(first.state,[file],{role:'design-brief'});
  assert.equal(second.state.dossier.brief,first.state.dossier.brief);assert.equal(second.state.dossier.documents.length,1);
  assert.equal(second.state.dossier.sourceRevision,first.state.dossier.sourceRevision);
});

test('optional document reader receives the original bytes and failures preserve the source attachment',async()=>{
  const file=new File(['reader protocol fixture, not a real PDF'],'brief.pdf'),calls=[];
  const result=await receiveProjectFiles(fresh(),[file],{role:'design-brief',documentTextReader:async({name,bytes})=>{calls.push({name,text:new TextDecoder().decode(bytes)});return {text:'自定义读取器的明确测试正文'};}});
  assert.deepEqual(calls,[{name:'brief.pdf',text:'reader protocol fixture, not a real PDF'}]);
  assert.equal(result.state.dossier.brief,'自定义读取器的明确测试正文');
  const failed=await receiveProjectFiles(fresh(),[file],{role:'design-brief',documentTextReader:async()=>{throw new Error('测试读取失败');}});
  assert.equal(failed.state.files.length,1);assert.equal(failed.state.dossier.brief,'');assert.ok(failed.messages.some(row=>row.includes('测试读取失败')));
});

test('condition editing preserves imported document provenance and explicit boolean false',async()=>{
  const source=new File(['项目费用范围：不含税。'],'scope.txt'),prepared=await prepareIntakeFile(source,{role:'design-brief'});
  let dossier=addProjectDocument(fresh().dossier,{...prepared.metadata,id:'scope-document'});
  dossier=setProjectCondition(dossier,'budget-include-tax',{value:true,source:'范围第 1 条',documentIds:['scope-document'],status:'confirmed',confirmedBy:'负责人'});
  const edited=updateProjectConditionInput(dossier,'budget-include-tax',{value:'false',unit:'',source:'修订范围第 1 条',confirmedBy:'负责人',confirmed:true});
  assert.deepEqual(edited.conditions[0].documentIds,['scope-document']);assert.equal(edited.conditions[0].value,false);assert.equal(dossier.conditions[0].value,true);
});

test('extracted text starts without inferred professional scope or fabricated acceptance and must be explicitly confirmed',()=>{
  const [extracted]=extractBriefRequirements('保留入口东侧的玻璃外观。');
  assert.deepEqual(extracted.disciplineIds,[]);assert.equal(extracted.acceptance,'');
  let dossier=addProjectRequirement(fresh().dossier,{...extracted,id:'requirement-a'});
  const fields={text:extracted.text,source:extracted.source,disciplineIds:[],acceptance:'逐项对照原方案',confirmedBy:'建筑师',status:'confirmed'};
  assert.throws(()=>updateProjectRequirementInput(dossier,'requirement-a',fields),/需求适用专业/);
  assert.throws(()=>updateProjectRequirementInput(dossier,'requirement-a',{...fields,disciplineIds:['architecture'],acceptance:'待结合项目确认验收口径'}),/实际验收口径/);
  dossier=updateProjectRequirementInput(dossier,'requirement-a',{...fields,disciplineIds:['architecture']});
  const report=analyzeProjectDossier(dossier);assert.ok(!report.missingInputs.some(row=>row.id==='requirements-architecture'));
  assert.ok(report.missingInputs.some(row=>row.id==='requirements-electrical'));
  dossier=updateProjectRequirementInput(dossier,'requirement-a',{...fields,disciplineIds:[],acceptance:'',confirmedBy:'',status:'captured'});
  assert.equal(dossier.requirements.length,1);assert.equal(dossier.requirements[0].status,'captured');assert.deepEqual(dossier.requirements[0].disciplineIds,[]);
});

test('calculator binding cannot carry a prior project or outdated source into a new calculation',()=>{
  const a=fresh('project-a').dossier,b=fresh('project-b').dossier,binding=projectSourceBinding(a);
  assert.equal(a.sourceRevision,b.sourceRevision);assert.equal(sameProjectSource(binding,b),false);assert.throws(()=>assertProjectSourceBinding(binding,b),/来源版本/);
  const edited=updateProjectDossierInfo(a,{brief:'任务书发生变化'});assert.equal(sameProjectSource(binding,edited),false);
  const reviewed=addProjectReview(a,{taskId:'intake.inventory',outcome:'pass',reviewer:'测试人',evidence:['合成记录']});assert.equal(sameProjectSource(binding,reviewed),true);
  assert.equal(sameProjectSource(null,null),true);assert.throws(()=>assertProjectSourceBinding(null,null),/来源版本/);
  const source=listDesignCalculators().find(row=>row.id==='electrical.load-and-drop').inputExample,blank=emptyDesignCalculationInputs(source);
  assert.equal(blank.voltageV,null);assert.equal(blank.basis.source,'');assert.equal(blank.loads[0].demandFactor,null);assert.equal(blank.loads[0].id,source.loads[0].id);
  assert.equal(source.voltageV,230);
});
