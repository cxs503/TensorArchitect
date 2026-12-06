import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SCENE, normalizeScene, sceneKey } from '../dist/core/facade-scene.js';
import { DEFAULT_APPEARANCE, DESIGN_PROPOSAL_SCHEMA, normalizeAppearance, validateDesignProposal, applyDesignAlternative, designInputKey, compositionMetrics, normalizeDesignState, normalizeDesignRun, normalizeDesignHistory } from '../dist/core/design-agent.js';

const clone=value=>JSON.parse(JSON.stringify(value));
const scene=normalizeScene(DEFAULT_SCENE);
const alternative=(index=0)=>({id:'option-'+index,name:['水平秩序','竖向节奏','入口重点'][index],intent:'以可编辑窗洞口和遮阳建立清晰的比例关系。',
  composition:{rhythm:'按窗中心重复形成节奏。',hierarchy:'重点窗使用强调色。',proportion:'保留现有窗洞口比例。'},
  appearance:{...clone(DEFAULT_APPEARANCE),pattern:['horizontal','vertical','grid'][index],accentWindowIds:index===2?['W01']:[]},
  operations:[{windowId:'W01',field:'overhang',from:.6,to:[.9,1.2,1.5][index]}],tradeoffs:['更深的遮阳会影响外观和天空可见比例。'],unverified:['连接节点和风荷载尚未验证。']});
const proposal=()=>({schemaVersion:1,briefSummary:'提供三个立面设计方向。',alternatives:[0,1,2].map(alternative)});
const run=(role='designer')=>({id:'run-'+role,role,provider:'openai',model:'test-model',startedAt:'2026-12-06T01:00:00.000Z',completedAt:'2026-12-06T01:00:01.000Z',latencyMs:1000,
  requestIds:['request-1'],usage:{inputTokens:100,outputTokens:200,totalTokens:300},attempts:1,repairs:0,inputHash:'a'.repeat(64),outputHash:'b'.repeat(64)});
const history=()=>({brief:'建筑师的测试任务。',scope:'retrofit',proposal:proposal(),critique:null,runs:[run()]});

test('valid model proposal executes an atomic, editable patch and retains physical and source inputs',()=>{
  const input=clone(scene);input.provenance.geometryReviewed=true;
  const before=clone(input),normalized=validateDesignProposal(JSON.stringify(proposal()),input),applied=applyDesignAlternative(input,normalized.alternatives[0]);
  assert.deepEqual(input,before);assert.equal(applied.scene.windows[0].overhang,.9);assert.equal(applied.scene.revision,input.revision+1);
  assert.equal(applied.scene.provenance.geometryReviewed,false);assert.equal(applied.layoutChanged,false);
  assert.deepEqual(applied.changes,[{windowId:'W01',field:'overhang',from:.6,to:.9}]);
  for(const key of ['facade','location','scenario','obstacles','constraints'])assert.deepEqual(applied.scene[key],input[key]);
  for(let i=0;i<input.windows.length;i++)for(const key of Object.keys(input.windows[i]).filter(k=>k!=='overhang'))assert.deepEqual(applied.scene.windows[i][key],input.windows[i][key]);
});

test('concept mode validates simultaneous aperture moves and keeps stable object IDs',()=>{
  const alt=alternative();alt.operations=[{windowId:'W01',field:'u',from:scene.windows[0].u,to:scene.windows[1].u},{windowId:'W02',field:'u',from:scene.windows[1].u,to:scene.windows[0].u}];
  const applied=applyDesignAlternative(scene,alt,{scope:'concept'});
  assert.equal(applied.layoutChanged,true);assert.equal(applied.scene.windows[0].u,scene.windows[1].u);
  assert.deepEqual(applied.scene.windows.map(w=>w.id),scene.windows.map(w=>w.id));
  assert.throws(()=>applyDesignAlternative(scene,alt,{scope:'retrofit'}),/既有立面/);
});

test('stale originals, locked objects, unknown windows and maximum projection are rejected without mutation',()=>{
  const cases=[
    (s,a)=>{a.operations[0].from=.5;},
    (s,a)=>{s.windows[0].locked=true;},
    (s,a)=>{a.operations[0].windowId='NoSuchWindow';},
    (s,a)=>{a.operations[0].to=s.constraints.maxProjection+.01;},
    (s,a)=>{a.operations.push({...a.operations[0]});}
  ];
  for(const mutate of cases){const s=clone(scene),a=alternative();mutate(s,a);const before=clone(s);assert.throws(()=>applyDesignAlternative(s,a));assert.deepEqual(s,before);}
  const locked=clone(scene),noop=alternative();locked.windows[0].locked=true;noop.operations[0].to=noop.operations[0].from;
  assert.throws(()=>applyDesignAlternative(locked,noop),/锁定/);
});

test('bad dimensions fail instead of being clamped or partially applied',()=>{
  for(const [field,to] of [['width',0],['u',500],['v',300],['height',100],['u',scene.windows[1].u],['leftFin',-.1]]){
    const alt=alternative();alt.operations.push({windowId:'W01',field,from:scene.windows[0][field],to});
    const before=clone(scene);assert.throws(()=>applyDesignAlternative(scene,alt,{scope:'concept'}));assert.deepEqual(scene,before);
  }
});

test('strict contract rejects unknown fields, null defaults, nonfinite values and executable payloads',()=>{
  const mutations=[
    p=>{p.apiKey='secret';},p=>{p.alternatives[0].scene=clone(scene);},
    p=>{p.alternatives[0].appearance.glassSHGC=.9;},p=>{p.alternatives[0].composition.score=99;},
    p=>{p.alternatives[0].operations[0].field='glassSHGC';},p=>{p.alternatives[0].operations[0].code='alert(1)';},
    p=>{p.alternatives[0].operations[0].to=NaN;},p=>{p.alternatives[0].operations[0].to=Infinity;},
    p=>{p.alternatives[0].operations[0].to='1.2';},p=>{p.alternatives[0].appearance.wall=null;},
    p=>{p.alternatives[0].appearance.materialIntent=null;},p=>{p.alternatives[0].appearance.pattern=null;},
    p=>{p.alternatives[0].appearance.accentWindowIds=null;},p=>{delete p.alternatives[0].appearance.accent;},
    p=>{p.alternatives[0].appearance.wall='url(https://example.invalid/a)';},
    p=>{p.alternatives[0].appearance.accentWindowIds=['missing'];},p=>{p.alternatives[0].appearance.accentWindowIds=['W01','W01'];},
    p=>{p.alternatives[0].appearance.pattern='masonry-executable';},p=>{p.alternatives[0].intent='x'.repeat(2001);}
  ];
  for(const mutate of mutations){const p=proposal();mutate(p);assert.throws(()=>validateDesignProposal(p,scene));}
  assert.throws(()=>validateDesignProposal('{"__proto__":{"apiKey":"secret"}}',scene));
  assert.throws(()=>validateDesignProposal('```json\n{}\n```',scene),/有效 JSON/);
  assert.throws(()=>validateDesignProposal(proposal(),scene,{scope:'anything'}),/设计范围/);
});

test('three alternatives must differ in visible state rather than names, rationale or material prose alone',()=>{
  const p=proposal();p.alternatives[1]={...clone(p.alternatives[0]),id:'option-b',name:'Another name',intent:'不同说明'};
  p.alternatives[1].appearance.materialIntent=['另一个文字标签'];
  assert.throws(()=>validateDesignProposal(p,scene),/可编辑几何或可见外观/);
  p.alternatives[0].appearance.pattern='none';p.alternatives[1].appearance.pattern='none';p.alternatives[1].appearance.accent='#eeeeee';
  assert.throws(()=>validateDesignProposal(p,scene),/可编辑几何或可见外观/);
  p.alternatives.pop();assert.throws(()=>validateDesignProposal(p,scene),/3 个候选/);
});

test('appearance updates do not invalidate physics but do invalidate design input identity',()=>{
  const original=clone(scene);original.provenance.geometryReviewed=true;
  const alt=alternative();alt.operations=[];alt.appearance.wall='#AbCdEf';
  const applied=applyDesignAlternative(original,alt);
  assert.equal(sceneKey(applied.scene),sceneKey(original));assert.equal(applied.scene.revision,original.revision);
  assert.equal(applied.scene.provenance.geometryReviewed,true);assert.equal(applied.appearance.wall,'#abcdef');
  assert.notEqual(designInputKey(original),designInputKey(original,applied.appearance));
  const shuffled=clone(original);shuffled.windows.reverse();shuffled.name='new label';
  assert.equal(designInputKey(original),designInputKey(shuffled));
  shuffled.scenario.dni--;assert.notEqual(designInputKey(original),designInputKey(shuffled));
  const normalized=normalizeAppearance();normalized.materialIntent.push('test');assert.equal(DEFAULT_APPEARANCE.materialIntent.length,2);
});

test('composition descriptors agree with actual aperture geometry without an aesthetic score',()=>{
  const metrics=compositionMetrics(scene);
  assert.ok(Math.abs(metrics.windowArea-29.04)<1e-10);assert.equal(metrics.facadeArea,96);assert.ok(Math.abs(metrics.openingRatio-.3025)<1e-10);
  assert.deepEqual({windowCount:metrics.windowCount,meanAspectRatio:metrics.meanAspectRatio,aspectRatioSpread:metrics.aspectRatioSpread,rowCount:metrics.rowCount,columnCount:metrics.columnCount,widthTypes:metrics.widthTypes,heightTypes:metrics.heightTypes,shadeDepthTypes:metrics.shadeDepthTypes},
    {windowCount:6,meanAspectRatio:1,aspectRatioSpread:0,rowCount:2,columnCount:3,widthTypes:1,heightTypes:1,shadeDepthTypes:2});
  assert.equal(metrics.score,undefined);
});

test('stored designs and histories accept bounded provider metadata and reject credential/raw-response fields',()=>{
  const state=normalizeDesignState({brief:'测试',name:'设计',appearance:alternative().appearance,provenance:run()},scene);
  assert.deepEqual(state.provenance,run());assert.deepEqual(normalizeDesignHistory([history()])[0],history());
  for(const mutate of [
    h=>{h.runs[0].apiKey='secret';},h=>{h.runs[0].authorization='Bearer secret';},
    h=>{h.runs[0].rawResponse={headers:{}};},h=>{h.runs[0].usage.token='secret';},
    h=>{h.runs[0].usage.inputTokens=Infinity;},h=>{h.runs[0].inputHash='not-a-hash';},
    h=>{h.runs[0].role='system';},h=>{h.runs[0].completedAt='2026-02-30T01:00:00.000Z';},
    h=>{h.runs[0].completedAt='2026-12-05T01:00:00.000Z';},h=>{h.brief='x'.repeat(6001);},
    h=>{h.response='unbounded provider response';}
  ]){const h=history();mutate(h);assert.throws(()=>normalizeDesignHistory([h]));}
  assert.throws(()=>normalizeDesignHistory(Array.from({length:11},history)),/10 次/);
  assert.throws(()=>normalizeDesignHistory(Array(3)),/空缺项/);
  const injected=[history()];injected.apiKey='secret';assert.throws(()=>normalizeDesignHistory(injected),/不允许/);
  assert.throws(()=>normalizeDesignState({provenance:run('critic')},scene),/designer/);
  assert.throws(()=>normalizeDesignRun({...run(),headers:{Authorization:'secret'}}),/未知/);
});

test('historical critique must reference each actual candidate and carry a critic run',()=>{
  const h=history();h.critique={summary:'三案比较。',recommendedId:'option-0',reviews:h.proposal.alternatives.map(a=>({alternativeId:a.id,strengths:['节奏清楚。'],concerns:['需验证节点。'],nextStep:'复核真实尺寸。'}))};
  assert.throws(()=>normalizeDesignHistory([h]),/critic/);h.runs.push(run('critic'));
  assert.equal(normalizeDesignHistory([h])[0].critique.recommendedId,'option-0');
  h.critique.reviews[1].alternativeId='missing';assert.throws(()=>normalizeDesignHistory([h]),/不存在/);
});

test('provider schema requires the same closed object fields and three candidates as runtime validation',()=>{
  assert.equal(DESIGN_PROPOSAL_SCHEMA.additionalProperties,false);
  assert.equal(DESIGN_PROPOSAL_SCHEMA.properties.alternatives.minItems,3);
  assert.equal(DESIGN_PROPOSAL_SCHEMA.properties.alternatives.maxItems,3);
  const altSchema=DESIGN_PROPOSAL_SCHEMA.properties.alternatives.items;
  assert.deepEqual([...altSchema.required].sort(),Object.keys(alternative()).sort());
  assert.equal(altSchema.properties.operations.items.additionalProperties,false);
  assert.equal(Object.isFrozen(altSchema.properties.appearance.properties),true);
});
