import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject,buildingProjectKey} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {createDesignProduction,createProductionTask,runDesignProduction,createProductionDelivery} from '../../dist/core/design-production.js';
import {getAgentTool,executeAgentTool} from '../../dist/core/agent-tool-catalog.js';
const TOOL='hvac.fan-supply-tree.bim',SYS='SYS-AIR';
async function fixture(){
 const project=createBimDemoProject({id:'SYNTHETIC-FAN-TREE'}),level=project.levels[0],building=project.buildings.find(b=>b.id===level.buildingId),world=p=>[p[0]+building.x,p[1]+building.y,p[2]+level.elevation];
 project.bim.elements=project.bim.elements.filter(e=>e.systemId!==SYS);
 const add=(id,category,geometry)=>project.bim.elements.push({id,name:id,category,levelId:level.id,typeId:'TYPE-'+category.toUpperCase(),materialId:null,systemId:SYS,phase:'new',locked:false,description:'Synthetic bounded test',classification:null,properties:[],geometry});
 const box=(x,y)=>({kind:'box',x,y,z:2,width:1,depth:1,height:1,rotation:0});
 const duct=(id,a,b,section='rectangle')=>add(id,'duct',{kind:'segment',start:a,end:b,section,...(section==='circle'?{diameter:.5}:{width:.6,height:.4}),wallThickness:.01});
 add('fan','equipment',box(0,0));duct('trunk',[1,.5,2.5],[4,.5,2.5]);duct('a',[4,.5,2.5],[4,3,2.5]);duct('b',[8,.5,2.5],[4,.5,2.5],'circle');add('ta','equipment',box(3.5,3));add('tb','equipment',box(8,0));
 const w=createDesignProduction({project:normalizeBuildingProject(project)}),t=createProductionTask(TOOL,{taskId:'fan-tree',project:w.project});
 const d=(id,parentId,lossK,direction='start-to-end')=>({id,parentId,lossK,direction,minFlowM3S:0,maxFlowM3S:10,source:'Synthetic K and flow range'});
 const end=(id,ductId,lossK,portM)=>({id,ductId,lossK,portM,portSource:'Synthetic box face port',minFlowM3S:0,maxFlowM3S:10,requiredFlowM3S:.1,source:'Synthetic terminal K',limitSource:'Synthetic terminal service'});
 Object.assign(t.input,{systemId:SYS,expectedProjectSHA256:await hashJSON(w.project),geometrySource:'Synthetic geometry',topologySource:'Synthetic supply direction and topology',fan:{objectId:'fan',portM:world([1,.5,2.5]),portSource:'Synthetic fan outlet',basis:'fixed-speed-common-total-pressure',densityKgM3:1.2,densitySource:'Synthetic air',curveSource:'Synthetic fixed speed curve',curve:[{flowM3S:0,totalPressurePa:100,totalEfficiency:0},{flowM3S:6,totalPressurePa:0,totalEfficiency:.6}]},ducts:[d('trunk','fan',5),d('a','trunk',10),d('b','trunk',2.5,'end-to-start')],terminals:[end('ta','a',30,world([4,3,2.5])),end('tb','b',7.5,world([8,.5,2.5]))]});
 t.objectIds=['fan','trunk','a','b','ta','tb'];w.tasks=[t];return w;
}
const near=(a,b,tol=1e-10)=>assert.ok(Math.abs(a-b)<=tol*Math.max(1,Math.abs(b)),`${a} vs ${b}`);
const run=async w=>(await runDesignProduction(w)).tasks[0];
test('current BIM fan and asymmetric branches, exact independent operating point and geometry',async()=>{
 const w=await fixture(),r=await run(w);assert.equal(r.status,'calculated',JSON.stringify(r.error));const {analysis:a,association:b,segments:s}=r.result.results,k=85/9,m=100/6,q=200/(m+Math.sqrt(m*m+400*k)),p=k*q*q;
 near(a.equivalentLossK,k);near(a.fan.operatingPoint.flowM3S,q);near(a.fan.operatingPoint.fanTotalPressurePa,p);near(a.fan.operatingPoint.shaftPowerW,p/.1);near(a.network.terminals[0].flowM3S,q/3);near(a.network.terminals[1].flowM3S,2*q/3);near(a.interfaceResiduals.maxNormalized,0);near(s[0].lengthM,3);near(s[0].innerAreaM2,.58*.38);near(s[2].innerAreaM2,Math.PI*.48**2/4);near(s[2].velocityMS,2*q/3/(Math.PI*.48**2/4));assert.equal(b.objectHashes.length,6);assert.equal(b.projectSHA256,w.tasks[0].input.expectedProjectSHA256);assert.equal(b.connections.length,5);assert.ok(b.connections.every(c=>c.gapM===0));assert.equal(r.result.readyForConstruction,false);assert.ok(getAgentTool(TOOL));assert.deepEqual((await executeAgentTool(TOOL,{...w.tasks[0].input,project:w.project})).results,r.result.results);
});
test('source and current object binding, geometric gaps, wrong direction, system omissions and invalid inputs block',async()=>{
 const bad=[w=>w.tasks[0].objectIds.pop(),w=>w.tasks[0].bindings=[],w=>w.tasks[0].input.expectedProjectSHA256='0'.repeat(64),w=>w.tasks[0].input.fan.portM[1]+=.01,w=>w.tasks[0].input.ducts[2].direction='start-to-end',w=>w.tasks[0].input.ducts[1].parentId='b',w=>w.tasks[0].input.terminals[0].portM[2]+=.01,w=>w.tasks[0].input.terminals[0].portSource='',w=>w.tasks[0].input.ducts[0].source='',w=>w.tasks[0].input.topologySource=null,w=>{w.tasks[0].input.ducts.pop();w.tasks[0].input.terminals.pop();w.tasks[0].objectIds=['fan','trunk','a','ta'];},w=>w.tasks[0].input.ducts[0].lossK=-1];
 for(const mutate of bad){const w=await fixture();mutate(w);const r=await run(w);assert.equal(r.status,'blocked',JSON.stringify({mutate:String(mutate),error:r.error,status:r.status}));}
});
test('geometry edit invalidates full digest and explicit rebind recomputes, endpoint shift stays blocked',async()=>{
 const w=await fixture(),a=await run(w),t=w.tasks[0];w.project.bim.elements.find(e=>e.id==='trunk').geometry.width=.7;assert.equal((await run(w)).status,'stale');t.projectKey=buildingProjectKey(w.project);assert.equal((await run(w)).status,'blocked');t.input.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(w.project));const b=await run(w);assert.equal(b.status,'calculated');assert.notEqual(b.resultSHA256,a.resultSHA256);near(b.result.results.segments[0].innerAreaM2,.68*.38);w.project.bim.elements.find(e=>e.id==='a').geometry.start[0]+=.01;t.projectKey=buildingProjectKey(w.project);t.input.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(w.project));assert.equal((await run(w)).status,'blocked');
});
test('failed service/curve preserves actual diagnostic and blocks downstream',async()=>{
 for(const patch of [t=>t.input.terminals[0].requiredFlowM3S=9,t=>t.input.fan.curve=[{flowM3S:0,totalPressurePa:100,totalEfficiency:0},{flowM3S:.1,totalPressurePa:99,totalEfficiency:.4}],t=>t.input.ducts[0].maxFlowM3S=.1]){const w=await fixture(),t=w.tasks[0];patch(t);const downstream=structuredClone(t);downstream.id='downstream';downstream.dependsOn=[t.id];w.tasks.push(downstream);const r=await runDesignProduction(w);assert.equal(r.tasks[0].status,'requires-correction');assert.ok(r.tasks[0].resultSHA256);assert.equal(r.tasks[0].result.results.analysis.serviceComplete,false);assert.equal(r.tasks[1].status,'blocked');}
});
test('actual same-task CAD, full geometry and terminal tables and calculation book with manifest',async()=>{
 const w=await fixture(),d=await createProductionDelivery(w,{createdAt:'2026-12-11T00:00:00Z'}),f=new Map(d.files.map(x=>[x.name,x.content])),idx=JSON.parse(f.get('drawing-index.json'));assert.equal(d.report.summary.calculatedCount,1);assert.equal(d.report.readyForConstruction,false);assert.ok(f.get('tasks/fan-tree/calculation-book.html').includes('Synthetic fan outlet'));assert.ok(f.get('tasks/fan-tree/tables/fan-tree-ducts.csv').includes('trunk'));assert.ok(f.get('tasks/fan-tree/tables/fan-tree-terminals.csv').includes('Synthetic terminal service'));const sheet=idx.find(s=>s.taskId==='fan-tree'&&s.sourceReferences.some(r=>r.diagramId==='fan-tree-plan'&&r.sourceLineCount===3));assert.ok(sheet);assert.match(f.get(sheet.dxf),/LINE/);for(const m of d.manifest.files)assert.equal(createHash('sha256').update(f.get(m.name)).digest('hex'),m.sha256);
});
