import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject,buildingProjectKey} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {createDesignProduction,createProductionTask,runDesignProduction,createProductionDelivery} from '../../dist/core/design-production.js';
import {getAgentTool,executeAgentTool} from '../../dist/core/agent-tool-catalog.js';
const TOOL='plumbing.gravity-drainage.bim',OBJECT='BIM-L01-pipe-1';
async function fixture(){
 const project=createBimDemoProject({id:'SYNTHETIC-DRAINAGE'}),p=project.bim.elements.find(e=>e.id===OBJECT);
 p.name='合成重力排水管';p.geometry={kind:'segment',start:[2,8,2.7],end:[12,8,2.6],section:'circle',diameter:.22,wallThickness:.01};
 const w=createDesignProduction({project:normalizeBuildingProject(project)}),t=createProductionTask(TOOL,{taskId:'drainage',project:w.project});
 Object.assign(t.input,{objectId:OBJECT,systemId:p.systemId,expectedProjectSHA256:await hashJSON(w.project),direction:'start-to-end',geometrySource:'Synthetic reviewed geometry',serviceSource:'Synthetic gravity service and flow direction',demandM3s:.005,demandSource:'Synthetic demand',manningN:.013,roughnessSource:'Synthetic roughness',maxFillRatio:.5,fillLimitSource:'Synthetic limit; not code'});t.objectIds=[OBJECT];w.tasks=[t];return w;
}
const near=(a,b,tol=1e-10)=>assert.ok(Math.abs(a-b)<=tol*Math.max(Math.abs(b),1e-12),`${a} vs ${b}`);
test('current pipe geometry drives analytical half-full capacity and independent reference normal depth',async()=>{
 const w=await fixture(),r=await runDesignProduction(w),t=r.tasks[0];assert.equal(t.status,'calculated',JSON.stringify(t.error));const {analysis:a,association:b}=t.result.results;
 near(b.innerDiameterM,.2);near(b.slope,.01);near(b.runM,10);near(b.dropM,.1);near(a.capacity.flowM3s,Math.PI*.2**2/8*(.2/4)**(2/3)*Math.sqrt(.01)/.013);near(a.operating.depthM,.05278070065833162,1e-8);near(a.operating.flowM3s,.005,1e-8);
 assert.equal(b.projectSHA256,w.tasks[0].input.expectedProjectSHA256);assert.equal(b.objectId,OBJECT);assert.equal(t.result.readyForConstruction,false);assert.equal(r.readyForConstruction,false);assert.ok(getAgentTool(TOOL));assert.deepEqual((await executeAgentTool(TOOL,{...w.tasks[0].input,project:w.project})).results,t.result.results);
});
test('missing current binding, stale model and explicit rebind never silently recalculate old inputs',async()=>{
 const w=await fixture(),t=w.tasks[0];t.objectIds=[];assert.equal((await runDesignProduction(w)).tasks[0].status,'blocked');t.objectIds=[OBJECT];const original=await runDesignProduction(w);
 w.project.bim.elements.find(e=>e.id===OBJECT).geometry.diameter=.24;assert.equal((await runDesignProduction(w)).tasks[0].status,'stale');t.projectKey=buildingProjectKey(w.project);assert.equal((await runDesignProduction(w)).tasks[0].status,'blocked');t.input.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(w.project));const r=await runDesignProduction(w);assert.equal(r.tasks[0].status,'calculated');assert.notEqual(r.tasks[0].resultSHA256,original.tasks[0].resultSHA256);
});
test('missing service, wrong flow direction, system mismatch and unknown conditions reject',async()=>{
 for(const patch of [{direction:'end-to-start'},{serviceSource:null},{systemId:'SYS-AIR'},{manningN:null},{fillLimitSource:''}]){const w=await fixture();Object.assign(w.tasks[0].input,patch);assert.equal((await runDesignProduction(w)).tasks[0].status,'blocked',JSON.stringify(patch));}
});
test('capacity exceedance retains evidence but blocks dependent tasks',async()=>{
 const w=await fixture();w.tasks[0].input.demandM3s=.1;const b=createProductionTask(TOOL,{taskId:'dependent',project:w.project});b.input=structuredClone(w.tasks[0].input);b.objectIds=[OBJECT];b.dependsOn=['drainage'];w.tasks.push(b);const r=await runDesignProduction(w);assert.equal(r.tasks[0].status,'requires-correction');assert.equal(r.tasks[0].result.results.analysis.operating,null);assert.ok(r.tasks[0].resultSHA256);assert.equal(r.tasks[1].status,'blocked');
});
test('same task exports actual plan centerline, source-bound calculation book, CSV and verified manifest',async()=>{
 const w=await fixture(),d=await createProductionDelivery(w,{createdAt:'2026-12-10T00:00:00Z'}),files=new Map(d.files.map(f=>[f.name,f.content]));assert.equal(d.report.summary.calculatedCount,1);assert.ok(files.get('tasks/drainage/calculation-book.html').includes('Synthetic gravity service'));assert.ok(files.get('tasks/drainage/tables/gravity-drainage-summary.csv').includes(OBJECT));const sheet=d.sheets.find(s=>s.taskId==='drainage'&&s.sourceReferences.some(r=>r.diagramId==='gravity-drainage-plan'&&r.sourceLineCount===1));assert.ok(sheet);const ix=JSON.parse(files.get('drawing-index.json')).find(s=>s.taskId==='drainage'&&s.sourceReferences.some(r=>r.diagramId==='gravity-drainage-plan'));assert.match(files.get(ix.dxf),/LINE/);for(const f of d.manifest.files)assert.equal(createHash('sha256').update(files.get(f.name)).digest('hex'),f.sha256);assert.equal(d.report.readyForConstruction,false);
});

test('drainage sources and flow direction bind from explicitly typed condition register',async()=>{
 const w=await fixture(),t=w.tasks[0];const fields=['direction','geometrySource','serviceSource','demandSource','roughnessSource','fillLimitSource'];
 const direct=await runDesignProduction(w);assert.equal(direct.tasks[0].status,'calculated');
 for(const field of fields){const parameterId='drainage-'+field;w.parameters.push({id:parameterId,label:field,discipline:'plumbing',kind:'string',unit:'text',value:t.input[field],status:'provisional',source:'Synthetic input; not project evidence',confirmedBy:'',note:''});t.input[field]=null;t.bindings.push({targetPath:[field],source:{kind:'parameter',id:parameterId},targetUnit:'text'});}
 const bound=await runDesignProduction(w);assert.equal(bound.tasks[0].status,'calculated',JSON.stringify(bound.tasks[0].error));assert.deepEqual(bound.tasks[0].result.results,direct.tasks[0].result.results);assert.equal(bound.tasks[0].usedParameters.length,fields.length);assert.equal(bound.readyForConstruction,false);
 for(const p of w.parameters){const old=p.value;p.value=null;p.status='missing';const r=await runDesignProduction(w);assert.equal(r.tasks[0].status,'blocked');assert.match(r.tasks[0].error.message,/缺少参数/);assert.equal(r.tasks[0].result,null);p.value=old;p.status='provisional';}
 w.parameters[0].value='end-to-start';const reverse=await runDesignProduction(w);assert.equal(reverse.tasks[0].status,'blocked');assert.match(reverse.tasks[0].error.message,/逆坡/);assert.equal(reverse.readyForConstruction,false);
});
