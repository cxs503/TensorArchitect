import test from 'node:test';
import assert from 'node:assert/strict';
import {renderEngineeringResults} from '../dist/bim-engineering-results.js';
import {createBimDemoProject,listBimObjects} from '../dist/core/bim-model.js';
import {createEngineeringDemo,applyEngineeringCommands,engineeringReport} from '../dist/core/bim-engineering.js';

test('report renderer presents calculated results, residuals, actual deformation, CPM and unknown cost',()=>{
  let p=createBimDemoProject();p=applyEngineeringCommands(p,[{op:'replace-all',value:createEngineeringDemo(p)}]);
  const report=engineeringReport(p,listBimObjects(p),{date:'2026-12-06'}),before=JSON.stringify(report),html=renderEngineeringResults(report);
  for(const text of ['采样最大位移','全局 ΣM','放大变形','位移显示放大','连续方程最大残差','压力边界供给','Re / 流态','信息要求','关键路径施工甘特图','零总时差关键任务','行未计价','待录入','设备资产与维护'])assert.ok(html.includes(text),text);
  assert.ok(html.includes('<svg'));assert.ok(!html.includes('NaN'));assert.ok(!html.includes('Infinity'));assert.equal(JSON.stringify(report),before);
});

test('renderer escapes user text in HTML, SVG labels, diagnostics and provenance',()=>{
  let p=createBimDemoProject();p=applyEngineeringCommands(p,[{op:'replace-all',value:createEngineeringDemo(p)}]);const report=engineeringReport(p,listBimObjects(p));
  const attack='</text><img src=x onerror="alert(1)"><script>alert(2)</script>&';
  report.projectId=attack;report.structure.nodes[0].name=attack;report.structure.members[0].name=attack;report.structure.assumptions=[attack];report.mep.nodes[0].name=attack;report.lifecycle.schedule.tasks[0].name=attack;report.lifecycle.cost.rows[0].name=attack;
  report.spatial={status:'failed',summary:{starts:1,reachable:0,passed:0,failed:1},nodes:[{id:'S',name:attack,levelId:attack,position:[0,0,0],kind:'start'}],routes:[{name:attack,startId:'S',spaceId:'SPACE',reachable:false,distance:null}],edges:[],results:[{requirementId:'R',requirementName:attack,source:attack,region:attack,effectiveDate:'2026-12-06',status:'fail',actual:null,threshold:1,reason:attack}],diagnostics:[{message:attack,objectIds:[attack]}]};
  const html=renderEngineeringResults(report);assert.ok(!html.includes('<img'));assert.ok(!html.includes('<script'));assert.ok(html.includes('&lt;img'));assert.ok(html.includes('&quot;alert(1)&quot;'));assert.ok(html.includes('未连通空间'));assert.ok(html.includes('规则来源'));
});

test('missing and stale sections explain why no calculation result is shown',()=>{
  assert.ok(renderEngineeringResults(null).includes('尚无工程报告'));
  const html=renderEngineeringResults({structure:{status:'stale',nodes:[{name:'STALE_NODE',x:0,y:0}],members:[]},mep:{status:'stale',nodes:[{name:'STALE_FLOW'}]},spatial:{status:'stale'},information:{status:'not-configured'}});
  assert.ok(html.includes('请重新提取分析模型'));assert.ok(html.includes('未展示旧流量'));assert.ok(html.includes('请重新构建路线'));assert.ok(!html.includes('STALE_NODE'));assert.ok(!html.includes('STALE_FLOW'));
});

test('section option limits the tab to its own results while retaining project context',()=>{
  const report={projectId:'MODEL-A',projectRevision:5,structure:{status:'not-configured'},mep:{status:'not-configured'}};
  const html=renderEngineeringResults(report,{section:'structure'});assert.ok(html.includes('MODEL-A'));assert.ok(html.includes('结构分析'));assert.ok(!html.includes('机电流体网络'));assert.ok(!html.includes('信息要求 · IDS'));assert.ok(!html.includes('施工计划、成本'));assert.throws(()=>renderEngineeringResults(report,{section:'unknown'}),/未知/);
});
