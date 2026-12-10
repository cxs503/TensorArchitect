import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {runBimMeshPlateAnalysis} from '../../dist/core/structural/bim-mesh-plate.js';
import {createMeshPlateProductionExample} from '../../dist/core/structural/plate-production-tools.js';
import {createDesignProduction,createProductionTask,runDesignProduction,createProductionDelivery} from '../../dist/core/design-production.js';
import {createHash} from 'node:crypto';
import {executeAgentTool,getAgentTool} from '../../dist/core/agent-tool-catalog.js';
const objectId='BIM-L01-foundation-1',toolId='structure.plate.bim-mesh';
const near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`${a} != ${b}`);
const make=async()=>{
 const p=createBimDemoProject({id:'SYNTHETIC-BIM-MESH'});
 p.bim.elements.find(o=>o.id===objectId).geometry={kind:'extrusion',profile:[[2,3],[5,3],[5,6],[2,6]],holes:[[[3,4],[3,5],[4,5],[4,4]]],height:.15,z:-.4};
 const project=normalizeBuildingProject(p),model=createMeshPlateProductionExample();
 model.foundationModulusNPerM3=2e7;for(const n of model.nodes)n.fixed=[false,false,false];
 return {project,objectId,expectedProjectSHA256:await hashJSON(project),geometrySource:'Synthetic native BIM extrusion for exact geometric comparison only',model};
};
const refresh=async p=>{p.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(p.project));};
test('actual holed extrusion matches oriented boundary and independent net area / constant Winkler solution',async()=>{
 const p=await make(),before=structuredClone(p),r=await runBimMeshPlateAnalysis(p),a=r.association;
 assert.deepEqual(p,before);assert.equal(a.objectId,objectId);assert.equal(a.projectSHA256,p.expectedProjectSHA256);assert.equal(a.boundary.openingCount,1);assert.equal(a.boundary.sourceBoundaryEdgeCount,8);assert.equal(a.boundary.meshBoundaryEdgeCount,16);near(a.areaM2,3*3-1*1);near(a.volumeM3,8*.15);near(r.analysis.execution.appliedForceN,8000);assert.ok(Math.max(...r.analysis.nodes.map(n=>Math.abs(n.deflectionM-1000/2e7)))<1e-12);
 const b=p.project.buildings[0],l=p.project.levels[0];near(a.nodes[0].position[0],b.x+2);near(a.nodes[0].position[1],b.y+3);near(a.nodes[0].position[2],l.elevation-.325);assert.equal(a.geometrySourceVerified,false);assert.equal(r.readyForConstruction,false);
});
test('area-preserving mesh translation or moved hole cannot be accepted as same BIM geometry',async()=>{
 const p=await make();p.model.nodes.forEach(n=>n.xM+=.01);await assert.rejects(()=>runBimMeshPlateAnalysis(p),/边界/);
 const q=await make();q.project.bim.elements.find(o=>o.id===objectId).geometry.holes[0].forEach(v=>v[0]+=.1);await refresh(q);await assert.rejects(()=>runBimMeshPlateAnalysis(q),/边界/);
 const filled=await make();filled.model.elements.push({id:'FILL',nodeIds:['N5','N6','N10','N9'],pressurePa:1000,source:'Synthetic invalid mesh'});await assert.rejects(()=>runBimMeshPlateAnalysis(filled),/净面积/);
 const miss=await make();miss.model.elements.pop();await assert.rejects(()=>runBimMeshPlateAnalysis(miss));
});
test('reject stale identity, thickness mismatch, missing conditions, derived or demolished object',async()=>{
 for(const [mutate,pattern,rebind] of [[p=>p.project.name+=' changed',/SHA-256/,false],[p=>p.model.thicknessM=.16,/板厚/,false],[p=>p.model.elements[0].pressurePa=null,/pressurePa/,false],[p=>p.objectId='slab-L01',/派生板/,false],[p=>p.project.bim.elements.find(o=>o.id===objectId).phase='demolished',/未拆除/,true]]){const p=await make();mutate(p);if(rebind)await refresh(p);await assert.rejects(()=>runBimMeshPlateAnalysis(p),pattern);}
});
test('same project task and delivered geometry, boundary report and world coordinates are hash-bound',async()=>{
 const p=await make(),w=createDesignProduction({project:p.project}),t=createProductionTask(toolId,{taskId:'native-holed-plate',project:p.project});t.input=p;t.objectIds=[objectId];w.tasks=[t];
 let r=await runDesignProduction(w);assert.equal(r.tasks[0].status,'calculated',JSON.stringify(r.tasks[0].error));assert.equal(r.tasks[0].association,'current-reference');assert.equal(r.tasks[0].result.results.association.boundary.openingCount,1);assert.ok(getAgentTool(toolId));assert.deepEqual((await executeAgentTool(toolId,p)).results.analysis,r.tasks[0].result.results.analysis);
 const d=await createProductionDelivery(w,{createdAt:'2026-12-10T00:00:00Z'}),files=new Map(d.files.map(f=>[f.name,f.content]));assert.ok(files.has('tasks/native-holed-plate/tables/plate-boundary.csv'));assert.ok(files.has('tasks/native-holed-plate/tables/plate-world-nodes.csv'));assert.ok(d.sheets.some(s=>s.taskId===t.id&&s.sourceReferences.some(r=>r.diagramId==='plate-analysis-mesh'&&r.sourceLineCount===24)));for(const f of d.manifest.files)assert.equal(createHash('sha256').update(files.get(f.name)).digest('hex'),f.sha256);assert.equal(d.report.readyForConstruction,false);
 t.objectIds=[];r=await runDesignProduction(w);assert.equal(r.tasks[0].status,'blocked');t.objectIds=[objectId];w.project.bim.elements.find(o=>o.id===objectId).geometry.height=.2;r=await runDesignProduction(w);assert.equal(r.tasks[0].status,'stale');
});
test('concave outer contour is matched without extending to its bounding box',async()=>{
 const p=await make();p.project.bim.elements.find(o=>o.id===objectId).geometry={kind:'extrusion',profile:[[2,3],[5,3],[5,5],[4,5],[4,6],[2,6]],holes:[],height:.15,z:-.4};await refresh(p);
 p.model.elements.push({id:'FILL',nodeIds:['N5','N6','N10','N9'],pressurePa:1000,source:'Synthetic center cell'});p.model.elements=p.model.elements.filter(e=>e.id!=='E8');const used=new Set(p.model.elements.flatMap(e=>e.nodeIds));p.model.nodes=p.model.nodes.filter(n=>used.has(n.id));
 const r=await runBimMeshPlateAnalysis(p);near(r.association.areaM2,8);assert.equal(r.association.boundary.openingCount,0);assert.equal(r.association.boundary.sourceBoundaryEdgeCount,6);assert.equal(r.association.boundary.meshBoundaryEdgeCount,12);
});
