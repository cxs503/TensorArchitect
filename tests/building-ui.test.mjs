import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,generateBuildingAlternatives,buildingProjectKey,saveBuildingVersion,applyBuildingAlternative} from '../dist/core/building-project.js';
import {serializeBuildingProject} from '../dist/core/building-io.js';
import {parseProjectFileForBuilding,inspectBuildingAlternatives,candidateMatchesProject,buildingModelSnapshot,buildingLaunchDetails} from '../dist/building-ui.js';

test('building import preserves the complete project and identifies old facade files instead of converting them',()=>{
 const project=createBuildingProject();assert.deepEqual(parseProjectFileForBuilding(serializeBuildingProject(project)),project);
 assert.throws(()=>parseProjectFileForBuilding(JSON.stringify({schemaVersion:2,current:{facade:{width:20}}})),/立面专项/);
 assert.throws(()=>parseProjectFileForBuilding('{invalid'),SyntaxError);
});
test('candidate display derives actual analysis and ignores fabricated response metrics',()=>{
 const project=createBuildingProject(),alternatives=generateBuildingAlternatives(project);
 for(const a of alternatives)a.analysis={summary:{netSpaceArea:999999,errorCount:0}};
 const inspected=inspectBuildingAlternatives(project,{alternatives});assert.equal(inspected.length,3);
 for(const a of inspected){assert.equal(a.applicable,true);assert.notEqual(a.analysis.summary.netSpaceArea,999999);assert.equal(a.analysis.summary.netSpaceArea,a.project.spaces.reduce((n,s)=>n+s.width*s.depth,0));}
});
test('stale candidates and repeated designs cannot become apparently adoptable results',()=>{
 const project=createBuildingProject(),alternatives=generateBuildingAlternatives(project),changed=structuredClone(project);changed.revision++;
 assert.equal(candidateMatchesProject(project,alternatives[0]),true);assert.equal(candidateMatchesProject(changed,alternatives[0]),false);
 assert.throws(()=>inspectBuildingAlternatives(changed,{alternatives}),/过期/);
 const repeated=alternatives.map((a,i)=>({...a,id:'test-'+i,project:structuredClone(alternatives[0].project)}));
 assert.throws(()=>inspectBuildingAlternatives(project,{alternatives:repeated}),/没有实际/);
 assert.throws(()=>inspectBuildingAlternatives(project,{alternatives:alternatives.slice(0,2)}),/恰好三套/);
});
test('locked parameter layouts retain their explicit blocked reason in the candidate UI',()=>{
 const project=createBuildingProject();project.spaces[0].locked=true;
 const alternatives=generateBuildingAlternatives(project),inspected=inspectBuildingAlternatives(project,{alternatives});
 assert.equal(inspected.length,3);const blocked=inspected.filter(a=>!a.applicable);assert.ok(blocked.length>0);for(const a of blocked){assert.equal(a.project,null);assert.match(a.adoptionError,/锁定/);assert.equal(a.analysis,null);}
});
test('a response cannot enable adoption after changing a locked object',()=>{
 const original=createBuildingProject(),alternatives=generateBuildingAlternatives(original),project=structuredClone(original);project.spaces[0].locked=true;
 for(const a of alternatives)a.baseKey=buildingProjectKey(project);
 const inspected=inspectBuildingAlternatives(project,{alternatives});for(const a of inspected){assert.equal(a.applicable,false);assert.match(a.adoptionError,/锁定/);}
});

test('model request snapshot excludes history while retaining the exact active model and adoption history',()=>{
 let project=createBuildingProject();for(let i=0;i<3;i++)project=saveBuildingVersion(project,'Saved '+i);
 project.designRuns=[{id:'run-history',brief:'Past design conversation',source:'model-generated',run:{provider:'test',model:'fixture'},createdAt:'2026-12-06T00:00:00.000Z'}];
 project.issues=[{id:'issue-history',title:'Coordination record',discipline:'architecture',status:'open',note:'Keep in local project',objectIds:[]}];
 const before=structuredClone(project),snapshot=buildingModelSnapshot(project);
 assert.deepEqual(snapshot.versions,[]);assert.deepEqual(snapshot.designRuns,[]);assert.deepEqual(snapshot.issues,[]);assert.equal(buildingProjectKey(snapshot),buildingProjectKey(project));
 for(const key of ['site','buildings','levels','spaces','walls','openings','program','constraints','appearance','brief'])assert.deepEqual(snapshot[key],project[key]);
 assert.ok(JSON.stringify(snapshot).length<JSON.stringify(project).length/2);assert.deepEqual(project,before);
 const candidates=inspectBuildingAlternatives(project,{alternatives:generateBuildingAlternatives(snapshot)}),adopted=applyBuildingAlternative(project,candidates[0]);
 assert.deepEqual(adopted.versions,before.versions);assert.deepEqual(adopted.designRuns,before.designRuns);assert.deepEqual(adopted.issues,before.issues);
});


test('multi-building handoff describes the tallest building and preserves conversion restrictions',async()=>{
 const {createMassingStudy,createBuildingFromStudy}=await import('../dist/core/architecture-massing.js');
 const study=createMassingStudy({typeId:'education.primary',inputs:{classrooms:4}},{overrides:{strategy:'courtyard',parameters:{width:96,depth:72,height:12,levels:3,voidRatio:.3,spacing:8,rotation:0}}});
 const project=createBuildingFromStudy(study,null,{mode:'preserve-blocks'}),review=buildingLaunchDetails(project);
 assert.match(review.description,/4 栋、最高 3 层/);assert.doesNotMatch(review.description,/12 层/);
 assert.equal(review.conversion,project.provenance.note);assert.match(review.conversion,/独立|连通|连接/);
});
