import test from 'node:test';
import assert from 'node:assert/strict';
import {createMassingStudy,createBuildingFromStudy,massingTransferCapabilities,massingMesh} from '../dist/core/architecture-massing.js';
import {analyzeBuildingProject} from '../dist/core/building-project.js';
import {serializeBuildingProject,parseBuildingProject,exportBuildingIFC} from '../dist/core/building-io.js';

const makeStudy=strategy=>createMassingStudy({typeId:'education.primary',inputs:{classrooms:4}},{overrides:{strategy,parameters:{width:96,depth:72,height:12,levels:3,voidRatio:.3,spacing:6}}});

test('courtyard transfer retains the actual empty courtyard and all four wing footprints',()=>{
  const study=makeStudy('courtyard'),before=structuredClone(study),cap=massingTransferCapabilities(study),project=createBuildingFromStudy(study,null,{mode:'preserve-blocks'});
  assert.equal(cap.preserveBlocks,true);assert.equal(project.buildings.length,4);assert.equal(project.provenance.kind,'massing-orthogonal-blocks');
  for(const [i,block] of cap.blocks.entries()){
    const building=project.buildings[i];assert.ok(Math.abs(building.x-12-block.x)<1e-8);assert.ok(Math.abs(building.y-12-block.y)<1e-8);assert.equal(building.width,block.width);assert.equal(building.depth,block.depth);
    const levels=project.levels.filter(level=>level.buildingId===building.id);assert.ok(Math.abs(Math.max(...levels.map(level=>level.elevation+level.height))-block.height)<1e-6);
  }
  const centre={x:12+48,y:12+36};assert.ok(project.buildings.every(b=>!(centre.x>b.x&&centre.x<b.x+b.width&&centre.y>b.y&&centre.y<b.y+b.depth)));
  const footprint=project.buildings.reduce((area,b)=>area+b.width*b.depth,0);assert.ok(Math.abs(footprint-96*72*(1-.3**2))<1e-6);
  assert.equal(analyzeBuildingProject(project).summary.geometryValid,true);assert.equal(analyzeBuildingProject(project).summary.engineeringApproved,false);
  assert.match(project.provenance.note,/未建立跨翼室内门/);assert.deepEqual(study,before);
  assert.deepEqual(parseBuildingProject(serializeBuildingProject(project)),project);
});

test('cluster transfer keeps gaps, different building heights and IFC building identities',()=>{
  const study=makeStudy('cluster'),project=createBuildingFromStudy(study,null,{mode:'preserve-blocks'}),cap=massingTransferCapabilities(study);
  assert.equal(project.buildings.length,4);assert.equal(new Set(cap.blocks.map(b=>b.height)).size,4);
  for(const building of project.buildings)assert.ok(project.levels.some(level=>level.buildingId===building.id));
  assert.equal((exportBuildingIFC(project).match(/=IFCBUILDING\(/g)||[]).length,4);
  assert.equal(analyzeBuildingProject(project).summary.geometryValid,true);
});

test('unsupported freeform or non-orthogonal study is rejected without silently taking its envelope',()=>{
  for(const strategy of ['shells','ring','pilotis','terraces']){
    const study=makeStudy(strategy);assert.equal(massingTransferCapabilities(study).preserveBlocks,false);
    assert.throws(()=>createBuildingFromStudy(study,null,{mode:'preserve-blocks'}),/庭院和组团/);
  }
  const study=makeStudy('courtyard');study.parameters.rotation=15;
  assert.equal(massingTransferCapabilities(study).preserveBlocks,false);assert.throws(()=>createBuildingFromStudy(study,null,{mode:'preserve-blocks'}),/90°/);
  const simplified=createBuildingFromStudy(study,null,{mode:'envelope'});assert.equal(simplified.buildings.length,1);assert.match(simplified.provenance.note,/未保留/);
  study.parameters.rotation=90;const project=createBuildingFromStudy(study,null,{mode:'preserve-blocks'}),mesh=massingMesh(study);
  assert.equal(project.site.width,mesh.bounds.width+24);assert.equal(project.site.depth,mesh.bounds.depth+24);
});
