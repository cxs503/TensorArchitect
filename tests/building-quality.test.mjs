import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject} from '../dist/core/building-project.js';
import {analyzeBuildingDesignQuality} from '../dist/core/building-quality.js';
import {renderCandidateDesignQuality} from '../dist/building-ui.js';

function schoolFixture(){
  const project=createBuildingProject({width:60,depth:36,floorCount:1});
  project.brief.intent='模型声称：教室符合 68 m² 目标，平均偏差 0%，长宽比均为 1.2。';
  project.program=[{id:'P-CLASS',name:'普通教室',kind:'other',count:2,targetArea:68,minArea:68},{id:'P-MISSING',name:'未生成的辅导室',kind:'other',count:1,targetArea:20,minArea:10}];
  project.spaces=[
    {id:'S-CLASS-1',name:'教室一',kind:'other',levelId:project.levels[0].id,programId:'P-CLASS',x:1,y:1,width:19,depth:12,locked:false},
    {id:'S-CLASS-2',name:'教室二',kind:'other',levelId:project.levels[0].id,programId:'P-CLASS',x:25,y:1,width:21.5,depth:12,locked:false},
    {id:'S-UNASSIGNED',name:'交通空间',kind:'circulation',levelId:project.levels[0].id,programId:null,x:1,y:20,width:2,depth:10,locked:false},
  ];
  project.walls=[];project.openings=[];
  return project;
}

test('severely oversized 68 m² classrooms report their actual 228–258 m² geometry despite numerical prose claims',()=>{
  const project=schoolFixture(),before=structuredClone(project),quality=analyzeBuildingDesignQuality(project),rooms=quality.programs[0];
  assert.equal(rooms.targetArea,68);assert.equal(rooms.actualCount,2);assert.equal(rooms.areaMin,228);assert.equal(rooms.areaMax,258);
  assert.ok(Math.abs(rooms.averageAbsoluteRelativeDeviationPercent-257.3529411764706)<1e-10);
  assert.equal(rooms.aspectRatioMin,19/12);assert.equal(rooms.aspectRatioMax,21.5/12);
  assert.equal(quality.engineeringApproved,false);assert.equal(quality.purpose,'design-comparison');assert.deepEqual(project,before);
});

test('opposite deviations do not cancel, and unassigned spaces do not dilute target comparison',()=>{
  const project=schoolFixture();project.spaces[0].width=17;project.spaces[0].depth=2;project.spaces[1].width=17;project.spaces[1].depth=6;
  const quality=analyzeBuildingDesignQuality(project);
  assert.equal(quality.programs[0].averageAbsoluteRelativeDeviationPercent,50);
  assert.equal(quality.averageAbsoluteRelativeDeviationPercent,50);assert.equal(quality.matchedRoomCount,2);assert.equal(quality.unassignedSpaceCount,1);
});

test('missing room programs have no fabricated zero deviation or aspect ratio',()=>{
  const quality=analyzeBuildingDesignQuality(schoolFixture()),missing=quality.programs[1];
  assert.equal(missing.requestedCount,1);assert.equal(missing.actualCount,0);
  for(const key of ['areaMin','areaMax','averageAbsoluteRelativeDeviationPercent','aspectRatioMin','aspectRatioMax'])assert.equal(missing[key],null);
  const project=schoolFixture();project.spaces=project.spaces.filter(space=>space.programId===null);
  assert.equal(analyzeBuildingDesignQuality(project).averageAbsoluteRelativeDeviationPercent,null);
});

test('candidate quality presentation labels factual measurements and exposes target mismatch without inventing a pass threshold',()=>{
  const project=schoolFixture(),html=renderCandidateDesignQuality(project);
  assert.match(html,/实际几何测量 · 设计比较/);assert.match(html,/257\.4%/);assert.match(html,/228–258/);assert.match(html,/1\.58–1\.79/);
  assert.match(html,/不构成规范合格判定/);assert.match(html,/无对应房间/);assert.doesNotMatch(html,/模型声称|偏差 0%|均为 1\.2/);
  project.program[0].name='<img src=x onerror=alert(1)>';
  const escaped=renderCandidateDesignQuality(project);assert.ok(escaped.includes('&lt;img'));assert.ok(!escaped.includes('<img'));
});
