import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimDemoProject} from '../dist/core/bim-model.js';
import {createAuthoringDemoProject} from '../dist/core/bim-authoring-commands.js';
import {normalizeBuildingProject} from '../dist/core/building-project.js';
import {normalizeBimAgentActions,previewBimAgentActions,adoptBimAgentProposal,bimAgentEngineeringBlockers} from '../dist/core/bim-agent.js';
import {handleBimAgentRequest} from '../server/bim-agent-service.js';
import {emptyBimEngineering,createEngineeringDemo,applyEngineeringCommands,engineeringReport} from '../dist/core/bim-engineering.js';
import {createIntegratedBimProject} from '../dist/core/bim-integrated-example.js';
import {listBimObjects,applyBimCommands} from '../dist/core/bim-model.js';
import {buildSpatialRoutes,checkSpatialRequirements} from '../dist/core/bim-rules-spatial.js';

const rename=p=>[{tool:'model',arguments:{op:'update',collection:'materials',id:p.bim.materials[0].id,changes:{name:'项目核对后的材料名称'}},reason:'更新项目材料标识，不改变密度和单价'}];

test('BIM agent preview is nonmutating, uses actual kernels, and adoption records actions',()=>{
  const p=createBimDemoProject(),before=JSON.stringify(p),proposal=previewBimAgentActions(p,rename(p));
  assert.equal(JSON.stringify(p),before);assert.equal(proposal.applicable,true);assert.equal(proposal.evidence.engineeringApproved,false);
  const adopted=adoptBimAgentProposal(p,proposal);assert.equal(adopted.bim.materials[0].name,'项目核对后的材料名称');assert.equal(adopted.designRuns.at(-1).role,'bim-agent');assert.ok(adopted.revision>p.revision);
});
test('BIM agent replays actions rather than trusting forged candidates or verification flags',()=>{
  const p=createBimDemoProject(),proposal=previewBimAgentActions(p,rename(p));proposal.candidate.site.width=999;proposal.applicable=true;
  const adopted=adoptBimAgentProposal(p,proposal);assert.equal(adopted.site.width,p.site.width);
  proposal.actions=[{tool:'model',arguments:{op:'settings',changes:{clearance:0}},reason:'attempt bypass'}];assert.throws(()=>adoptBimAgentProposal(p,proposal));
});
test('BIM agent rejects stale versions and protects locks, rule definitions and thresholds',()=>{
  const p=createBimDemoProject(),proposal=previewBimAgentActions(p,rename(p)),newer=structuredClone(p);newer.revision++;
  assert.throws(()=>adoptBimAgentProposal(newer,proposal),/过期/);
  p.bim.elements[0].locked=true;const locked=normalizeBuildingProject(p),id=locked.bim.elements[0].id;
  assert.throws(()=>previewBimAgentActions(locked,[{tool:'model',arguments:{op:'remove',collection:'elements',id},reason:'remove locked object'}]),/锁定/);
  assert.throws(()=>normalizeBimAgentActions([{tool:'engineering',arguments:{op:'replace',section:'rules',value:[]},reason:'clear evidence rules'}]),/规则/);
  assert.throws(()=>normalizeBimAgentActions([{tool:'authoring',arguments:{op:'update',collection:'walls',id:'x',changes:{locked:false}},reason:'unlock'}]),/锁定/);
});
test('BIM tool transactions reject partial writes and execute linked authoring node batches',()=>{
  const p=createAuthoringDemoProject(),before=JSON.stringify(p);
  assert.throws(()=>previewBimAgentActions(p,[...rename(p),{tool:'model',arguments:{op:'update',collection:'materials',id:'missing',changes:{name:'bad'}},reason:'invalid reference'}]));assert.equal(JSON.stringify(p),before);
  const proposal=previewBimAgentActions(p,[{tool:'authoring',arguments:{op:'update',collection:'grids',id:'AG-X2',changes:{position:20.5}},reason:'调整轴距以优化平面'}]);
  assert.equal(proposal.candidate.bim.authoring.nodes.find(n=>n.gridXId==='AG-X2').x,20.5);
});
test('BIM agent refuses fresh hard clashes and cannot adopt a forged pass',()=>{
  const p=createBimDemoProject(),e=structuredClone(p.bim.elements.find(e=>e.category==='column'));e.id='AGENT-OVERLAPPING-COLUMN';e.name='错误重叠柱';
  const proposal=previewBimAgentActions(p,[{tool:'model',arguments:{op:'add',collection:'elements',value:e},reason:'检测新增冲突门禁'}]);
  assert.equal(proposal.applicable,false);assert.ok(proposal.evidence.newHardClashes.length>0);proposal.applicable=true;assert.throws(()=>adoptBimAgentProposal(p,proposal),/硬碰撞/);
});
test('BIM agent service reports configuration accurately and executes local preview without model claims',async()=>{
  let r=await handleBimAgentRequest(new Request('https://test/api/bim/status'));assert.equal((await r.json()).configured,false);
  const p=createBimDemoProject();r=await handleBimAgentRequest(new Request('https://test/api/bim/preview',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({project:p,actions:rename(p)})}));
  assert.equal(r.status,200);assert.equal((await r.json()).proposal.evidence.source,'deterministic-kernels');
  r=await handleBimAgentRequest(new Request('https://test/api/bim/agent',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({project:p,brief:'修改材料名称'})}));assert.equal(r.status,503);
});

test('AI cannot empty an existing solved analysis or remove/cancel existing loads and supports',()=>{
  let p=createBimDemoProject();p=applyEngineeringCommands(p,[{op:'replace-all',value:createEngineeringDemo(p)}]);const original=JSON.stringify(p),s=p.bim.engineering.structure;
  const rejected=[
    [{op:'replace',section:'structure',value:emptyBimEngineering().structure}],
    s.loads.map(load=>({op:'remove',collection:'structure.loads',id:load.id})),
    [{op:'upsert',collection:'structure.loads',value:{...s.loads[0],fy:0}}],
    [{op:'upsert',collection:'structure.loads',value:{...s.loads[0],id:'COUNTER-LOAD',fy:-s.loads[0].fy}}],
    [{op:'upsert',collection:'structure.nodes',value:{...s.nodes[0],restraints:[false,false,false]}}],
    [{op:'upsert',collection:'structure.materials',value:{...s.materials[0],E:s.materials[0].E*10}}],
  ];
  for(const commands of rejected)assert.throws(()=>previewBimAgentActions(p,commands.map(arguments_=>({tool:'engineering',arguments:arguments_,reason:'尝试通过减弱既有计算输入改变检查'}))),/不得清空|不得改写/);
  assert.equal(JSON.stringify(p),original);
});

test('AI cannot change a prescribed MEP pressure, demand, resistance or extraction fingerprint',()=>{
  let p=createBimDemoProject();p=applyEngineeringCommands(p,[{op:'replace-all',value:createEngineeringDemo(p)}]);const mep=p.bim.engineering.mep;
  const commands=[{op:'upsert',collection:'mep.nodes',value:{...mep.nodes[0],pressure:0}},{op:'upsert',collection:'mep.nodes',value:{...mep.nodes[1],demand:0}},{op:'upsert',collection:'mep.edges',value:{...mep.edges[0],minorLoss:0,enabled:false}},{op:'replace',section:'mep',value:{...mep,sourceGeometryHash:null,sourceAnalysisHash:null}}];
  for(const command of commands)assert.throws(()=>previewBimAgentActions(p,[{tool:'engineering',arguments:command,reason:'改变已记录的网络工况'}]),/不得改写/);
});

test('AI cannot delete existing physical objects or hide collisions through demolition phases',()=>{
  const p=createBimDemoProject(),e=p.bim.elements.find(e=>e.category==='column'),before=JSON.stringify(p);
  assert.throws(()=>previewBimAgentActions(p,[{tool:'model',arguments:{op:'remove',collection:'elements',id:e.id},reason:'删除冲突构件'}]),/不得移除已有/);
  assert.throws(()=>previewBimAgentActions(p,[{tool:'model',arguments:{op:'update',collection:'elements',id:e.id,changes:{phase:'demolished'}},reason:'将冲突构件移出检查'}]),/拆除阶段/);
  assert.equal(JSON.stringify(p),before);
});

test('new actual information failures and applicability removal block proposal adoption',()=>{
  let p=createBimDemoProject();const e=p.bim.elements.find(e=>e.category==='equipment');e.properties.push({set:'Project',name:'AssetNumber',type:'text',value:'EQ-TEST',unit:''});const data=emptyBimEngineering();data.rules=[{id:'ASSET-REQUIRED',name:'设备编号',applicability:{categories:['equipment'],objectIds:[e.id]},requirements:[{facet:'property',propertySet:'Project',name:'AssetNumber',operator:'exists'}],minOccurs:0,source:'固定项目交付要求'}];p=applyEngineeringCommands(p,[{op:'replace-all',value:data}]);
  const action={tool:'model',arguments:{op:'update',collection:'elements',id:e.id,changes:{properties:[]}},reason:'删除原本通过的信息'},proposal=previewBimAgentActions(p,[action]);assert.equal(proposal.applicable,false);assert.ok(proposal.blockers.some(b=>b.includes('新的信息要求')));assert.equal(proposal.evidence.engineering.information.summary.failed,1);proposal.applicable=true;assert.throws(()=>adoptBimAgentProposal(p,proposal),/信息要求/);
  const bypass=previewBimAgentActions(p,[{tool:'model',arguments:{op:'update',collection:'elements',id:e.id,changes:{category:'foundation',typeId:null,systemId:null}},reason:'通过改类别逃离信息规则'}]);assert.equal(bypass.applicable,false);assert.ok(bypass.blockers.some(b=>b.includes('适用范围')));
});

test('actual spatial staleness blocks AI and independently rebuilt new route failures remain blockers',()=>{
  const p=createIntegratedBimProject(),doorType=p.bim.types.find(t=>t.id==='AT-DOOR');
  const action={tool:'model',arguments:{op:'update',collection:'types',id:doorType.id,changes:{parameters:{...doorType.parameters,width:.8}}},reason:'缩窄实际外门'},proposal=previewBimAgentActions(p,[action]);assert.equal(proposal.applicable,false);assert.equal(proposal.evidence.engineering.spatial.status,'stale');assert.ok(proposal.blockers.some(b=>b.includes('空间/疏散路线已过期')));
  const before=engineeringReport(p,listBimObjects(p)),candidate=applyBimCommands(p,[action.arguments]),fresh=buildSpatialRoutes(candidate,{exitDoorIds:['A0-D0'],requirements:p.bim.engineering.spatial.requirements}),afterSpatial=checkSpatialRequirements(candidate,{spatial:fresh});assert.ok(afterSpatial.results.some(r=>r.requirementId==='DOOR-WIDTH'&&r.status==='fail'));
  const blockers=bimAgentEngineeringBlockers(before,{...before,spatial:afterSpatial});assert.ok(blockers.some(b=>b.includes('新的不通过项')));
  assert.deepEqual(bimAgentEngineeringBlockers(before,before),[],'Existing three 30 m example failures must remain visible without being reclassified as new failures.');
});

test('safe descriptive changes remain possible with protected engineering controls',()=>{
  const p=createIntegratedBimProject(),e=p.bim.elements.find(e=>e.category==='equipment'),proposal=previewBimAgentActions(p,[{tool:'model',arguments:{op:'update',collection:'elements',id:e.id,changes:{name:e.name+' · 已核对'}},reason:'更新设备标识，保留实际几何与专业输入'}]);assert.equal(proposal.applicable,true,proposal.blockers.join('；'));const adopted=adoptBimAgentProposal(p,proposal);assert.deepEqual(adopted.bim.engineering.structure,p.bim.engineering.structure);assert.deepEqual(adopted.bim.engineering.mep,p.bim.engineering.mep);assert.deepEqual(adopted.bim.engineering.spatial,p.bim.engineering.spatial);
});
