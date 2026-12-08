import test from 'node:test';
import assert from 'node:assert/strict';
import {solveFrame3DModal} from '../dist/core/structural-frame3d.js';
import {runProductionTool,productionCalculationBook,productionInputUnit} from '../dist/core/production-tools.js';
import {executeAgentTool,getAgentTool} from '../dist/core/agent-tool-catalog.js';
import {createDesignProduction,createProductionTask,runDesignProduction} from '../dist/core/design-production.js';
function beam(n,kind='bending'){
 const nodes=Array.from({length:n+1},(_,i)=>({id:'N'+i,position:[i/n,0,0],restraints:i===0?[true,true,true,true,true,true]:kind==='axial'?[false,true,true,true,true,true]:[true,false,true,true,true,false]}));
 return {id:'beam',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:'synthetic analytical benchmark'},nodes,materials:[{id:'mat',E:1,G:1,density:1,source:'synthetic'}],sections:[{id:'sec',A:1,Iy:1,Iz:1,J:1,source:'synthetic'}],members:Array.from({length:n},(_,i)=>({id:'M'+i,from:'N'+i,to:'N'+(i+1),materialId:'mat',sectionId:'sec',localY:[0,1,0]})),loadCases:[{id:'none',source:'zero static load; irrelevant to modal analysis'}]};
}
const input=(n,kind)=>({model:beam(n,kind),mass:{source:'unit density continuum benchmark',includeMemberMass:true,nodalMasses:[]},options:{modeCount:1}});
const relative=(a,b)=>Math.abs(a/b-1);
test('consistent-mass cantilever approaches independent continuum frequencies',()=>{
 const ref=1.875104068711961**2,coarse=solveFrame3DModal(input(1)),fine=solveFrame3DModal(input(8));
 const a=relative(2*Math.PI*coarse.modes[0].frequencyHz,ref),b=relative(2*Math.PI*fine.modes[0].frequencyHz,ref);
 assert.ok(a<.006&&b<1e-5&&b<a);assert.ok(fine.converged);assert.ok(fine.verification.maxResidual<1e-7);assert.equal(fine.engineeringApproved,false);
 assert.deepEqual(fine.modes[0].massNormalizedNodes[0].translation,[0,0,0]);assert.equal(fine.memberMassKg,1);
});
test('axial fixed-free bar converges to pi/2 rad/s; static loads do not define mass',()=>{
 const a=input(8,'axial'),r=solveFrame3DModal(a);
 assert.ok(relative(2*Math.PI*r.modes[0].frequencyHz,Math.PI/2)<.002);
 a.model.loadCases[0].nodalLoads=[{nodeId:'N8',forces:[100,0,0],moments:[0,0,0]}];
 assert.equal(solveFrame3DModal(a).modes[0].frequencyHz,r.modes[0].frequencyHz);
});
test('explicit tip mass SDOF, reject missing mass, mechanism, prescribed displacement and bad references',()=>{
 const a=input(1,'axial');a.mass.includeMemberMass=false;a.mass.nodalMasses=[{nodeId:'N1',massKg:4,inertiaKgM2:[0,0,0],source:'synthetic'}];
 const r=solveFrame3DModal(a);assert.ok(relative(r.modes[0].frequencyHz,.5/(2*Math.PI))<1e-12);
 a.mass.nodalMasses=[];assert.throws(()=>solveFrame3DModal(a),/mass/i);
 const b=input(1);b.model.materials[0].density=null;assert.throws(()=>solveFrame3DModal(b),/density/);
 const c=input(1);c.model.nodes[0].restraints=[false,false,false,false,false,false];assert.throws(()=>solveFrame3DModal(c));
 const d=input(1);d.model.nodes[0].prescribed=[.01,0,0,0,0,0];assert.throws(()=>solveFrame3DModal(d));
 const e=input(1);e.mass.nodalMasses=[{nodeId:'unknown',massKg:1,inertiaKgM2:[0,0,0],source:'test'}];assert.throws(()=>solveFrame3DModal(e));
});
test('production and agent share actual solver; calculation book and workspace expose frequency',async()=>{
 const a=input(4),r=await runProductionTool('structure.frame3d.modal',a);
 assert.equal(r.status,'calculated');assert.equal(r.results.readyForConstruction,false);assert.equal(r.tables[0].rows[0].frequencyHz,r.results.modes[0].frequencyHz);
 assert.equal(productionInputUnit('structure.frame3d.modal',['model']),'frame3d-model');
 assert.ok(getAgentTool('structure.frame3d.modal'));assert.deepEqual(await executeAgentTool('structure.frame3d.modal',a),r.results);
 assert.match(productionCalculationBook('structure.frame3d.modal',a,r,{taskId:'modal',inputSHA256:'test',createdAt:'2026-12-08'}),/固有频率/);
 const w=createDesignProduction(),task=createProductionTask('structure.frame3d.modal',{taskId:'modal',example:true});task.input=a;w.tasks.push(task);
 const result=await runDesignProduction(w,{createdAt:'2026-12-08T00:00:00Z'});assert.equal(result.tasks[0].status,'calculated');assert.equal(result.readyForConstruction,false);
});
