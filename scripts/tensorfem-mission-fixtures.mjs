#!/usr/bin/env node
/** Explicit numerical verification fixtures, never applied to a design project. */
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createBuildingProject} from '../dist/core/building-project.js';
import {serializeBuildingProject} from '../dist/core/building-io.js';
import {createBimDemoProject} from '../dist/core/bim-model.js';
import {createEngineeringDemo} from '../dist/core/bim-engineering.js';
import {emptyBimEngineering} from '../dist/core/bim-engineering-schema.js';
import {createTensorSolverJob,solveLinearFrame2D} from '../dist/core/bim-structural.js';

const source=createBuildingProject(),sourceHash=createHash('sha256').update(serializeBuildingProject(source)).digest('hex');
const beam=()=>({plane:'XZ',nodes:[{id:'A',x:0,y:0,restraints:[true,true,true]},{id:'B',x:3,y:0}],materials:[{id:'MAT',E:200e9}],sections:[{id:'SEC',A:.01,I:1e-5,depth:.2}],members:[{id:'BEAM',from:'A',to:'B',materialId:'MAT',sectionId:'SEC',uniformLoad:[0,0]}],loads:[{id:'LOAD',nodeId:'B',fx:0,fy:-1000,moment:0}],assumptions:['Independent numerical verification fixture: L=3 m, E=200 GPa, A=0.01 m2, I=1e-5 m4.','Explicit mathematical supports and loads are for solver verification, not courtyard engineering conditions.']});
const fixtures=[];
const add=(id,model,analytical=[])=>fixtures.push({id,job:createTensorSolverJob(source,{analysis:model}),project:source,expectedSourceHash:sourceHash,referenceJS:solveLinearFrame2D(model),analytical});
add('cantilever-tip-point-load',beam(),[
  {path:'nodes.1.uy',expected:-1000*3**3/(3*200e9*1e-5),formula:'P L^3 / (3 E I)'},
  {path:'nodes.1.rotation',expected:-1000*3**2/(2*200e9*1e-5),formula:'P L^2 / (2 E I)'},
  {path:'nodes.0.reactions.1',expected:1000,formula:'-P'},
  {path:'nodes.0.reactions.2',expected:3000,formula:'-P L'},
  {path:'strainEnergy',expected:2.25,formula:'P^2 L^3 / (6 E I)'}]);
const udl=beam();udl.loads=[];udl.members[0].uniformLoad=[0,-1000];
add('cantilever-transverse-uniform-load',udl,[
  {path:'nodes.1.uy',expected:-1000*3**4/(8*200e9*1e-5),formula:'q L^4 / (8 E I)'},
  {path:'nodes.1.rotation',expected:-1000*3**3/(6*200e9*1e-5),formula:'q L^3 / (6 E I)'},
  {path:'nodes.0.reactions.1',expected:3000,formula:'-q L'},
  {path:'nodes.0.reactions.2',expected:4500,formula:'-q L^2 / 2'}]);
const supported=structuredClone(udl);supported.nodes[0].restraints=[true,true,false];supported.nodes[1].restraints=[false,true,false];
add('simply-supported-transverse-uniform-load',supported,[
  {path:'nodes.0.reactions.1',expected:1500,formula:'-q L / 2'},
  {path:'nodes.1.reactions.1',expected:1500,formula:'-q L / 2'},
  {path:'nodes.0.rotation',expected:-1000*3**3/(24*200e9*1e-5),formula:'q L^3 / (24 E I)'},
  {path:'nodes.1.rotation',expected:1000*3**3/(24*200e9*1e-5),formula:'-q L^3 / (24 E I)'}]);
const axial=beam();axial.loads=[{id:'LOAD',nodeId:'B',fx:1000}];add('cantilever-axial-point-load',axial,[{path:'nodes.1.ux',expected:1000*3/(200e9*.01),formula:'P L / (E A)'},{path:'nodes.0.reactions.0',expected:-1000,formula:'-P'}]);
const rotated=beam();rotated.nodes[1].x=0;rotated.nodes[1].y=3;rotated.loads=[{id:'LOAD',nodeId:'B',fx:1000}];add('rotated-cantilever-point-load',rotated,[{path:'nodes.1.ux',expected:.0045,formula:'P L^3 / (3 E I), transformed to global +x'},{path:'nodes.0.reactions.0',expected:-1000,formula:'-Fx'},{path:'nodes.0.reactions.2',expected:3000,formula:'Fy*x - Fx*y equilibrium'}]);
const diagonal=structuredClone(udl);diagonal.nodes[1].x=3/Math.sqrt(2);diagonal.nodes[1].y=3/Math.sqrt(2);add('inclined-transverse-uniform-load',diagonal,[{path:'nodes.1.ux',expected:1000*3**4/(8*200e9*1e-5)/Math.sqrt(2),formula:'-sin(45deg) q L^4 / (8 E I)'},{path:'nodes.1.uy',expected:-1000*3**4/(8*200e9*1e-5)/Math.sqrt(2),formula:'cos(45deg) q L^4 / (8 E I)'}]);
const portal={plane:'XZ',nodes:[{id:'A',x:0,y:0,restraints:[true,true,true]},{id:'B',x:0,y:3},{id:'C',x:4,y:3},{id:'D',x:4,y:0,restraints:[true,true,true]}],materials:[{id:'CONCRETE',E:30e9},{id:'STEEL',E:200e9}],sections:[{id:'COL',A:.16,I:.00213333333333333,depth:.4},{id:'BM',A:.01,I:1e-5,depth:.2}],members:[{id:'AB',from:'A',to:'B',materialId:'CONCRETE',sectionId:'COL',uniformLoad:[0,0]},{id:'BC',from:'B',to:'C',materialId:'STEEL',sectionId:'BM',uniformLoad:[0,-1000]},{id:'DC',from:'D',to:'C',materialId:'CONCRETE',sectionId:'COL',uniformLoad:[0,0]}],loads:[{id:'POINT',nodeId:'B',fx:2000,fy:-5000}],assumptions:['Independent mixed-material numerical portal fixture; not a structural proposal for the courtyard.']};
add('mixed-material-portal',portal);

const blocked=[];
const block=(id,model,code)=>blocked.push({id,job:createTensorSolverJob(source,{analysis:model}),project:source,expectedCode:code});
block('empty-analysis',emptyBimEngineering().structure,'missing-analysis-model');
const noLoad=beam();noLoad.loads=[];block('unknown-loads-not-invented',noLoad,'missing-explicit-loads');
const axialUdl=beam();axialUdl.members[0].uniformLoad=[500,-1000];block('axial-distributed-load-not-discarded',axialUdl,'unsupported-axial-distributed-load');
const prescribed=beam();prescribed.nodes[0].prescribed=[.001,0,0];block('nonzero-prescribed-displacement-not-discarded',prescribed,'unsupported-prescribed-displacement');
const noSupport=beam();noSupport.nodes[0].restraints=[false,false,false];block('supports-not-invented',noSupport,'missing-supports');
const wrongHash=structuredClone(fixtures[0].job);wrongHash.analysis.loads[0].fy=-2000;blocked.push({id:'input-hash-change',job:wrongHash,project:source,expectedCode:'input-hash-mismatch'});
const wrongMap=structuredClone(fixtures[0].job);wrongMap.objectMap=[];blocked.push({id:'object-map-change',job:wrongMap,project:source,expectedCode:'object-map-mismatch'});
const wrongRevision=structuredClone(source);wrongRevision.revision++;blocked.push({id:'stale-project-revision',job:fixtures[0].job,project:wrongRevision,expectedCode:'source-revision-mismatch'});
const changedSource=structuredClone(source);changedSource.appearance.wall='#123456';blocked.push({id:'source-sha256-change',job:fixtures[0].job,project:changedSource,expectedSourceHash:sourceHash,expectedCode:'source-hash-mismatch'});
const stress=createTensorSolverJob(source,{analysis:beam(),requestedOutputs:['stress']});blocked.push({id:'unqualified-stress-output',job:stress,project:source,expectedCode:'unsupported-output'});
const courtyard=JSON.parse(readFileSync(new URL('../examples/courtyard-learning-centre.tensorarchitect-building.json',import.meta.url),'utf8'));
blocked.push({id:'real-courtyard-has-no-structural-model',job:createTensorSolverJob(courtyard,{analysis:emptyBimEngineering().structure}),project:courtyard,expectedCode:'missing-analysis-model'});
const associated=createBimDemoProject(),associatedModel=createEngineeringDemo(associated).structure,associatedJob=createTensorSolverJob(associated,{analysis:associatedModel});
fixtures.push({id:'explicit-bim-beam-verification-fixture',job:associatedJob,project:associated,referenceJS:solveLinearFrame2D(associatedModel),analytical:[],scope:'Existing independent BIM demonstration beam with explicit test supports/loads; not courtyard engineering.'});
blocked.push({id:'associated-model-requires-source',job:associatedJob,project:null,expectedCode:'source-project-required'});
const staleAssociated=structuredClone(associated);staleAssociated.bim.elements.find(e=>e.id===associatedJob.objectMap[0].objectId).geometry.end[0]+=.5;
blocked.push({id:'changed-associated-bim-geometry',job:associatedJob,project:staleAssociated,expectedCode:'association-mismatch'});
const mechanism=beam();mechanism.nodes[0].restraints=[true,true,false];
const failed=[{id:'rigid-body-mechanism-is-failed',job:createTensorSolverJob(source,{analysis:mechanism}),project:source}];
process.stdout.write(JSON.stringify({schemaVersion:1,fixtures,blocked,failed})+'\n');
