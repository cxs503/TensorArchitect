import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {createConstructionWorkspace,replaceConstructionCandidate,acceptConstructionRecognition,attachConstructionProject,isConstructionModelCurrent,constructionReviewKey,serializeConstructionWorkspace,parseConstructionWorkspace,verifyConstructionSources,constructionNumber,openConstructionWorkspaceStore} from '../dist/core/construction-session.js';
import {createSketchCandidate,createBuildingFromSketch,sketchSHA256} from '../dist/core/sketch-intake.js';
import {buildingProjectKey} from '../dist/core/building-project.js';
import {createConstructionContext,analyzeConstructionWorkflow} from '../dist/core/construction-workflow.js';

function candidate(){
  const c=createSketchCandidate({name:'斜边原图.png',mime:'image/png',sha256:'a'.repeat(64),width:100,height:100,units:'px'});
  c.walls=[{id:'wall-a',start:[10,10],end:[90,20],kind:'external',selected:true},{id:'wall-b',start:[90,20],end:[70,90],kind:'internal',selected:true}];return c;
}
const options={name:'Actual slanted sketch',calibration:{start:[10,10],end:[90,20],metres:8,confirmed:true},levelHeight:3.6,wallThickness:.2,slabThickness:.2,geometryConfirmed:true};
function workspace(){let state=createConstructionWorkspace({id:'workspace-test'});state.candidate=candidate();state=attachConstructionProject(state,createBuildingFromSketch(state.candidate,options));return state;}

test('new workspace contains no invented geometry, quantities, drawings or engineering confirmations',()=>{
  const state=createConstructionWorkspace({id:'workspace-empty'});
  assert.equal(state.project,null);assert.equal(state.candidate,null);assert.equal(isConstructionModelCurrent(state),false);
  assert.equal(state.geometry.levelHeight,'');assert.equal(state.geometry.wallThickness,'');assert.equal(state.geometry.scaleConfirmed,false);
  assert.equal(constructionReviewKey(state),null);
});

test('editing actual candidate invalidates model exports, while invalid edits leave state unchanged',()=>{
  const state=workspace(),original=structuredClone(state),changed=structuredClone(state.candidate);changed.walls[0].end=[80,25];
  assert.equal(isConstructionModelCurrent(state),true);const next=replaceConstructionCandidate(state,changed);
  assert.equal(isConstructionModelCurrent(next),false);assert.equal(next.geometry.geometryConfirmed,false);assert.equal(constructionReviewKey(next),null);
  assert.deepEqual(state,original);assert.deepEqual(next.project,original.project,'old geometry remains available for inspection, not labelled current');
  const bad=structuredClone(changed);bad.walls[0].end=[101,25];assert.throws(()=>replaceConstructionCandidate(state,bad),/图像范围/);assert.deepEqual(state,original);
  const built=attachConstructionProject(next,createBuildingFromSketch(next.candidate,options));assert.equal(isConstructionModelCurrent(built),true);assert.notEqual(buildingProjectKey(built.project),buildingProjectKey(state.project));
});

test('late recognition cannot overwrite later manual edits, another source, or another resolution',()=>{
  const state=workspace(),expected={sourceSHA256:state.candidate.source.sha256,inputRevision:state.inputRevision};
  const changed=structuredClone(state.candidate);changed.walls[0].kind='internal';const edited=replaceConstructionCandidate(state,changed);
  assert.throws(()=>acceptConstructionRecognition(edited,state.candidate,expected),/已变化/);
  const other=structuredClone(state);other.candidate.source.sha256='b'.repeat(64);assert.throws(()=>acceptConstructionRecognition(other,state.candidate,expected),/已变化/);
  const wrongSize=structuredClone(state.candidate);wrongSize.source.width=200;assert.throws(()=>acceptConstructionRecognition(state,wrongSize,expected),/不匹配/);
  const accepted=acceptConstructionRecognition(state,changed,expected);assert.equal(accepted.candidate.walls[0].kind,'internal');assert.equal(isConstructionModelCurrent(accepted),false);
  assert.throws(()=>acceptConstructionRecognition({...state,brief:'changed description'},changed,{...expected,brief:''}),/已变化/);
});

test('BIM round trip retains sidecar prices and marks old manual quantities and confirmations stale',()=>{
  const state=workspace(),oldKey=buildingProjectKey(state.project);
  state.context=createConstructionContext(state.project,{requiredDisciplines:['architecture'],conditions:[{id:'source-dimensions',name:'已核对尺寸',discipline:'architecture',value:'一层 3.6 m',source:'原图',status:'confirmed',confirmedBy:'设计师'}],budget:{currency:'CNY',scope:'明确墙体范围',scopeDeclaredComplete:true,items:[{id:'price-wall',name:'人工核定墙体',discipline:'architecture',objectIds:[],unit:'m³',quantitySource:'manual',quantity:12,unitRate:456,currency:'CNY',kind:'material',factor:1,priceSource:'项目报价单',priceDate:'2026-12-07',measurementBasis:'本次墙体核量'}]}});
  state.libraryDocumentId='document-linked';const revised=structuredClone(state.project);revised.name='BIM revised actual project';revised.revision++;
  const restored=attachConstructionProject(state,revised,{origin:'project',libraryDocumentId:'document-linked'});
  assert.equal(isConstructionModelCurrent(restored),true);assert.equal(restored.context.sourceProjectKey,oldKey);assert.equal(restored.context.budget.items[0].unitRate,456);assert.equal(restored.context.budget.items[0].sourceProjectKey,oldKey);
  const report=analyzeConstructionWorkflow(restored.project,restored.context);assert.equal(report.association.status,'stale');assert.equal(report.budget.rows[0].status,'stale');assert.equal(report.budget.rows[0].cost,null);assert.equal(report.summary.readyForConstruction,false);
  assert.throws(()=>attachConstructionProject(state,{...revised,id:'another-project'},{origin:'project'}),/另一项目/);
});

test('archive round trip retains partial form inputs and geometry but drops derived reports and extra properties',()=>{
  const state=workspace();state.drafts={budget:{limit:'',scope:'仍在输入的范围'},costs:{'unfinished-cost':{quantity:'',unitRate:'',name:'未保存费用'}}};state.geometry.openingHeights={opening1:{height:'',sill:'0'}};state.report={hugeDrawing:'x'.repeat(10000)};state.unwantedSecret='not part of a workspace';
  const raw=serializeConstructionWorkspace(state),restored=parseConstructionWorkspace(raw);
  assert.deepEqual(restored.drafts,state.drafts);assert.deepEqual(restored.geometry.openingHeights,state.geometry.openingHeights);assert.deepEqual(restored.project,state.project);assert.equal(restored.report,null);assert.ok(!raw.includes('hugeDrawing'));assert.ok(!raw.includes('unwantedSecret'));
  assert.throws(()=>parseConstructionWorkspace(JSON.stringify({...state,source:{kind:'image',name:'script',imageDataURL:'data:text/html;base64,PHNjcmlwdD4='}})),/只支持/);
});

test('recovery checks source bytes before trusting saved image or DXF candidates',async()=>{
  const state=createConstructionWorkspace({id:'workspace-image'}),bytes=new TextEncoder().encode('original exact image bytes'),hash=await sketchSHA256(bytes),url='data:image/png;base64,'+Buffer.from(bytes).toString('base64');
  state.source={kind:'image',name:'plan.png',originalDataURL:url,originalSHA256:hash,imageDataURL:url,imageSHA256:hash};state.candidate=createSketchCandidate({name:'plan.png',mime:'image/png',sha256:hash,width:20,height:20,units:'px'});
  await verifyConstructionSources(parseConstructionWorkspace(serializeConstructionWorkspace(state)));
  const tampered=structuredClone(state);tampered.source.imageDataURL='data:image/png;base64,'+Buffer.from('other bytes').toString('base64');await assert.rejects(()=>verifyConstructionSources(tampered),/摘要不匹配/);
  const wrongCandidate=structuredClone(state);wrongCandidate.candidate.source.sha256='c'.repeat(64);assert.throws(()=>serializeConstructionWorkspace(wrongCandidate),/摘要不一致/);
});

test('IndexedDB restores independent original sources and partial cost forms without localStorage payloads',async()=>{
  const indexedDB=new IDBFactory(),store=await openConstructionWorkspaceStore({indexedDB,name:'ui-state-persistence'});const a=workspace();a.source={kind:'manual',name:'手工草图',text:'actual tracing source'};a.drafts={costs:{cost1:{unitRate:'',quantity:'12.25'}}};a.libraryDocumentId='document-a';
  const b=createConstructionWorkspace({id:'workspace-other'});b.geometry.name='另一份工作';await Promise.all([store.save(a),store.save(b)]);
  const saved=await store.get(a.id);assert.deepEqual(saved.source,a.source);assert.deepEqual(saved.drafts,a.drafts);assert.equal(saved.libraryDocumentId,'document-a');
  assert.equal((await store.list()).length,2);assert.equal((await store.get(b.id)).project,null);assert.equal(await store.get('missing'),null);store.close();
});

test('blank amounts stay unknown; non-finite and negative cost inputs are not coerced to zero',()=>{
  assert.equal(constructionNumber('','单价',{nullable:true}),null);assert.equal(constructionNumber('0','单价',{nullable:true}),0);assert.equal(constructionNumber('12.5','数量'),12.5);
  for(const raw of [' ','not-a-number',Infinity,-1,true])assert.throws(()=>constructionNumber(raw,'数量'));
  assert.throws(()=>constructionNumber('','层高'),/请填写/);
});

test('partial form edits change the export guard even before submitted engineering inputs change',()=>{
  const state=workspace(),key=constructionReviewKey(state);state.drafts.costs={price1:{unitRate:'123'}};
  assert.notEqual(constructionReviewKey(state),key,'an in-flight package cannot finish with pre-edit cost inputs');
  assert.equal(isConstructionModelCurrent(state),true,'draft cost edits do not falsely invalidate actual model geometry');
});
