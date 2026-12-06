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
  assert.equal(quality.status,'fail');assert.equal(quality.readyForDesignReview,false);assert.equal(quality.acceptance.status,'fail');
  assert.equal(quality.areaTolerancePercent,1);assert.deepEqual(rooms.acceptedAreaRange,[68,68.68]);
  assert.deepEqual(rooms.outOfRangeIds,['S-CLASS-1','S-CLASS-2']);assert.equal(quality.programs[1].missingCount,1);
});

test('target-fit gate evaluates every room against the declared interval, original minimum, count and kind',()=>{
  const p=schoolFixture();p.program=p.program.slice(0,1);p.spaces=p.spaces.filter(s=>s.programId==='P-CLASS');
  p.spaces[0].width=8.5;p.spaces[0].depth=8;p.spaces[1].width=8.5;p.spaces[1].depth=8;
  let q=analyzeBuildingDesignQuality(p);assert.equal(q.status,'pass');assert.equal(q.readyForDesignReview,true);
  p.spaces[0].width=8.5*1.009;assert.equal(analyzeBuildingDesignQuality(p).status,'pass');
  p.spaces[0].width=8.5*1.011;q=analyzeBuildingDesignQuality(p);assert.equal(q.status,'fail');assert.deepEqual(q.programs[0].outOfRangeIds,['S-CLASS-1']);
  p.spaces[0].width=8.5*.999;assert.equal(analyzeBuildingDesignQuality(p).status,'fail','the original 68 m² minimum is not loosened by a ±1% comparison rule');
  p.spaces[0].width=8.5;p.spaces[0].kind='office';q=analyzeBuildingDesignQuality(p);assert.equal(q.status,'fail');assert.equal(q.programs[0].missingCount,1);assert.deepEqual(q.programs[0].mismatchedKindIds,['S-CLASS-1']);
  assert.equal(q.engineeringApproved,false);
});

test('unassigned spare rooms are measured explicitly and never count toward the programme or dilute deviation',()=>{
  const p=schoolFixture();p.spaces.push({id:'S-RESERVE',name:'待分配备用空间',kind:'other',levelId:p.levels[0].id,programId:null,x:1,y:11,width:20,depth:15,locked:false});
  const q=analyzeBuildingDesignQuality(p);assert.equal(q.reserveAreaM2,300);assert.equal(q.unassignedAreaM2,320);assert.equal(q.status,'fail');
  assert.equal(q.matchedRoomCount,2);assert.ok(q.maxAbsoluteRelativeDeviationPercent>200);assert.equal(q.programs[1].actualCount,0);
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
