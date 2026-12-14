import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILDING_FAMILIES, TYPOLOGY_AXES, getBuildingType, resolveBuildingProfile,
  createProjectForType, evaluateTypeRequirements, buildTypeBrief, searchBuildingTypes
} from '../dist/core/building-types.js';
import {createBuildingProject, normalizeBuildingProject, normalizeDesignProfile, analyzeBuildingProject, buildingProjectKey} from '../dist/core/building-project.js';

test('catalog covers distinct functional families without treating style as a use',()=>{
  const types=BUILDING_FAMILIES.flatMap(f=>f.types);
  assert.equal(BUILDING_FAMILIES.length,20);
  assert.ok(types.length>=100);
  assert.equal(new Set(types.map(t=>t.id)).size,types.length);
  assert.equal(Object.keys(TYPOLOGY_AXES).length,10);
  assert.ok(TYPOLOGY_AXES.style.options.some(o=>o.value==='modernism'));
  assert.ok(!types.some(t=>t.id.includes('modernism')));
  assert.ok(searchBuildingTypes('学校').some(t=>t.familyId==='education'));
  assert.equal(searchBuildingTypes('not-a-real-building-type').length,0);
  assert.equal(getBuildingType('healthcare.emergency').inputs.find(f=>f.key==='careMode').defaultValue,'emergency');
  const form=getBuildingType('housing.apartment');
  form.inputs.find(f=>f.key==='units').defaultValue=99;
  assert.notEqual(getBuildingType('housing.apartment').inputs.find(f=>f.key==='units').defaultValue,99);
});

test('every family produces editable geometry with its own functional rooms',()=>{
  const roomNames=new Set();
  for(const family of BUILDING_FAMILIES){
    const profile=resolveBuildingProfile({typeId:family.types[0].id});
    const project=createProjectForType(profile),normalized=normalizeBuildingProject(project);
    assert.equal(analyzeBuildingProject(normalized).summary.geometryValid,true,family.id);
    assert.ok(project.spaces.length>0&&project.walls.length>0&&project.openings.length>0,family.id);
    assert.ok(project.spaces.every(s=>s.locked===false),family.id);
    assert.equal(project.designProfile.typeId,profile.typeId);
    assert.equal(project.provenance.geometryReviewed,false);
    const result=evaluateTypeRequirements(profile,project);
    assert.equal(result.engineeringApproved,false);
    assert.ok(result.missingInputs.some(f=>f.key==='jurisdiction'));
    assert.ok(result.checks.some(c=>c.id==='engineering.approval'&&c.status==='pending'));
    roomNames.add(project.program.map(p=>p.name).join('|'));
  }
  assert.equal(roomNames.size,20,'families must not all share one office program');
});

test('new synthetic type sites satisfy existing coverage and FAR controls without relaxing them',()=>{
  const controls=createBuildingProject().constraints;
  for(const typeId of ['sport.stadium','industry.factory','logistics.warehouse']){
    const profile=resolveBuildingProfile({typeId}),before=structuredClone(profile);
    const project=createProjectForType(profile),analysis=analyzeBuildingProject(project);
    assert.deepEqual(project.constraints,controls,typeId+' must keep project controls');
    assert.equal(project.buildings[0].width,profile.inputs.width);
    assert.equal(project.buildings[0].depth,profile.inputs.depth);
    assert.equal(project.levels.length,profile.inputs.floorCount);
    for(const code of ['coverage','floor-area-ratio'])assert.equal(analysis.checks.find(c=>c.code===code).status,'pass',typeId+' '+code);
    assert.match(project.provenance.note,/合成场地假设/);
    assert.match(project.provenance.note,/未改变建筑尺寸、空间需求或控制阈值/);
    assert.equal(project.provenance.geometryReviewed,false);
    assert.equal(analysis.summary.engineeringApproved,false);
    assert.deepEqual(profile,before,'factory must not rewrite the request');
  }
});

test('normalizing an existing fixed-site project preserves its boundary and exposes its conflict',()=>{
  const project=createProjectForType({typeId:'sport.stadium'}),building=project.buildings[0];
  project.site.width=building.width+24;project.site.depth=building.depth+24;
  project.site.name='已导入的固定地块；不得扩大';
  project.provenance={...project.provenance,kind:'survey-import',note:'本测试固定地块边界，不调用类型工厂重新设计。'};
  const before=structuredClone(project),reopened=normalizeBuildingProject(project);
  assert.deepEqual(reopened.site,before.site);
  assert.deepEqual(reopened.constraints,before.constraints);
  assert.equal(analyzeBuildingProject(reopened).checks.find(c=>c.code==='coverage').status,'fail');
  assert.deepEqual(project,before);
});

test('school and housing capacities reserve different real space counts',()=>{
  const schoolProfile=resolveBuildingProfile({typeId:'education.primary',inputs:{classrooms:4,learnersPerClass:20}});
  const school=createProjectForType(schoolProfile);
  const classes=school.spaces.filter(s=>s.programId==='P-education-primary-class');
  assert.equal(classes.length,4);
  assert.match(school.brief.intent,/每班计划学习人数：20/);
  assert.ok(school.program.some(p=>p.name.includes('专用教学')));
  assert.ok(!school.program.some(p=>p.name.includes('团队工作区')));
  const homeProfile=resolveBuildingProfile({typeId:'housing.apartment',inputs:{units:5}});
  const home=createProjectForType(homeProfile);
  assert.equal(home.spaces.filter(s=>s.programId==='P-housing-apartment-units').length,5);
  school.spaces.splice(school.spaces.indexOf(classes[0]),1);
  const after=evaluateTypeRequirements(schoolProfile,school);
  assert.equal(after.checks.find(c=>c.id==='program.P-education-primary-class').status,'fail','removed spaces must invalidate requirements');
});

test('mixed uses preserve independent quantities and disclose unsolved area allocation',()=>{
  const profile=resolveBuildingProfile({
    typeId:'housing.apartment',inputs:{units:4,unitArea:55},
    mixedUses:[{typeId:'retail.shop',share:.3,inputs:{tenants:3,unitArea:70}}]
  });
  assert.equal(profile.mixedUses.length,2);
  assert.equal(profile.mixedUses.find(u=>u.typeId==='housing.apartment').share,.7);
  assert.equal(profile.mixedUses.find(u=>u.typeId==='retail.shop').inputs.unitArea,70);
  const project=createProjectForType(profile);
  assert.equal(project.spaces.filter(s=>s.programId==='P-housing-apartment-units').length,4);
  assert.equal(project.spaces.filter(s=>s.programId==='P-retail-shop-retail').length,3);
  const result=evaluateTypeRequirements(profile,project);
  assert.equal(result.checks.find(c=>c.id==='mixed.allocations').status,'pending');
  assert.equal(result.checks.find(c=>c.id==='mixed.interfaces').status,'pending');
  assert.deepEqual(resolveBuildingProfile(profile),profile,'canonical mixed profiles must be reusable');
  const compact={typeId:'housing.apartment',inputs:{units:4,width:50},mixedUses:[{typeId:'housing.apartment',share:.7},{typeId:'retail.shop',share:.3}]};
  assert.deepEqual(resolveBuildingProfile(normalizeDesignProfile(compact)),resolveBuildingProfile(compact),'portable profile normalization must not reset primary input overrides');
  assert.equal(resolveBuildingProfile({...compact,mixedUses:[{typeId:'housing.apartment',share:1,inputs:{units:4}}]}).inputs.width,50,'partial primary inputs inherit remaining main requirements');
});

test('invalid values, ambiguous mixes and unsupported dimensions are rejected',()=>{
  const invalid=[
    {typeId:'made-up.building'},
    {typeId:'education.primary',inputs:{classrooms:2.5}},
    {typeId:'education.primary',inputs:{classrooms:NaN}},
    {typeId:'education.primary',inputs:{classrooms:Infinity}},
    {typeId:'education.primary',inputs:{classrooms:'6'}},
    {typeId:'education.primary',inputs:{classrooms:0}},
    {typeId:'education.primary',inputs:{playSpaceRequired:'yes'}},
    {typeId:'education.primary',inputs:{unrelatedOfficeField:8}},
    {typeId:'education.primary',inputs:{location:{city:'somewhere'}}},
    {typeId:'healthcare.clinic',inputs:{careMode:'self-certified'}},
    {typeId:'education.primary',axes:{style:'school'}},
    {typeId:'education.primary',axes:{unknown:'unknown'}},
    {typeId:'education.primary',axes:{style:['modernism']}},
    {typeId:'education.primary',sourceCaseId:'../../not-an-id'},
    {typeId:'housing.apartment',mixedUses:[{typeId:'housing.apartment',share:.5}]},
    {typeId:'housing.apartment',mixedUses:[{typeId:'retail.shop',share:1}]},
    {typeId:'housing.apartment',mixedUses:[{typeId:'retail.shop',share:0}]},
    {typeId:'housing.apartment',mixedUses:[{typeId:'retail.shop',share:.2},{typeId:'retail.shop',share:.2}]},
    {typeId:'housing.apartment',mixedUses:[{typeId:'housing.apartment',share:1,inputs:{units:99}}]}
  ];
  for(const value of invalid)assert.throws(()=>resolveBuildingProfile(value),undefined,JSON.stringify(value));
  assert.throws(()=>resolveBuildingProfile({typeId:'housing.apartment',inputs:JSON.parse('{"__proto__":{"polluted":true}}')}));
  assert.equal({}.polluted,undefined);
});

test('conditional professional tasks stay pending when the relevant requirement is enabled',()=>{
  const ordinary=resolveBuildingProfile({typeId:'healthcare.clinic',inputs:{isolationRequired:false}});
  const isolation=resolveBuildingProfile({typeId:'healthcare.clinic',inputs:{isolationRequired:true}});
  assert.equal(evaluateTypeRequirements(ordinary).checks.find(c=>c.id==='healthcare.clinic.task.isolation').status,'not-applicable');
  assert.equal(evaluateTypeRequirements(isolation).checks.find(c=>c.id==='healthcare.clinic.task.isolation').status,'pending');
  assert.equal(evaluateTypeRequirements(isolation).summary.pass,0,'a brief alone cannot certify a building');
  const zeroGuest=resolveBuildingProfile({typeId:'hospitality.visitor-centre'});
  assert.equal(zeroGuest.inputs.guestRooms,0,'zero is a valid explicit input');
  assert.equal(createProjectForType(zeroGuest).spaces.filter(s=>s.kind==='residential').length,0);
});

test('case and design-language references do not manufacture source or engineering approval',()=>{
  const profile=resolveBuildingProfile({typeId:'culture.museum',sourceCaseId:'research-case',axes:{form:'freeform',style:'modernism',lifecycle:'adaptive-reuse'}});
  const project=createProjectForType(profile),checks=evaluateTypeRequirements(profile,project);
  assert.equal(project.designProfile.sourceCaseId,'research-case');
  assert.equal(project.provenance.geometryReviewed,false);
  assert.match(buildTypeBrief(profile),/不是该案例的测绘、复刻或工程模型/);
  for(const axis of ['form','style','lifecycle'])assert.equal(checks.checks.find(c=>c.id==='axis.'+axis).status,'pending');
  assert.equal(checks.engineeringApproved,false);
  const changed=structuredClone(project);changed.designProfile.inputs.publicHalls++;
  assert.notEqual(buildingProjectKey(changed),buildingProjectKey(project));
  assert.equal(evaluateTypeRequirements(profile,changed).checks.find(c=>c.id==='project.profile').status,'fail');
});

test('conflicting area requirements stay visible instead of being relaxed for a passing result',()=>{
  const profile=resolveBuildingProfile({typeId:'housing.apartment',inputs:{unitArea:400,sharedRooms:0,width:42,depth:24}});
  const before=structuredClone(profile);
  assert.throws(()=>createProjectForType(profile),error=>error.code==='layout-infeasible'&&!!error.diagnostics);
  assert.deepEqual(profile,before,'infeasibility must not shrink areas or rewrite the request');
  assert.equal(profile.inputs.unitArea,400);
});

test('preserved orthogonal blocks use total bounds and maximum per-building storeys with explicit evidence',()=>{
  const project=createProjectForType({typeId:'housing.detached'}),building=project.buildings[0];
  project.site.width=110;project.site.depth=60;
  project.buildings.push({...building,id:'B02',name:'独立体块二',x:60,width:24});
  const level=project.levels[0];
  project.levels.push({...level,id:'B02-L01',buildingId:'B02'},
    {...level,id:'B02-L02',buildingId:'B02',elevation:level.height});
  project.provenance.kind='massing-orthogonal-blocks';
  const profile=resolveBuildingProfile({...project.designProfile,inputs:{...project.designProfile.inputs,width:72,depth:20,floorCount:2}});
  project.designProfile=profile;
  const result=evaluateTypeRequirements(profile,project);
  for(const key of ['width','depth','floorCount','floorHeight']){
    const check=result.checks.find(check=>check.id==='envelope.'+key);
    assert.equal(check.status,'pass',key);
    assert.equal(check.evidence.semantics,'all-building-bounds-and-maximum-storeys');
    assert.equal(check.evidence.buildingCount,2);
  }
  const floors=result.checks.find(check=>check.id==='envelope.floorCount');
  assert.equal(floors.evidence.actual,2,'two buildings have three storey records but a maximum of two storeys');
  assert.deepEqual(floors.evidence.perBuilding.map(item=>item.floorCount),[1,2]);
  assert.equal(floors.evidence.maximumTopElevation,2*level.height);
  assert.equal(result.engineeringApproved,false);
  const changed=structuredClone(project);changed.buildings[1].width++;
  assert.equal(evaluateTypeRequirements(profile,changed).checks.find(check=>check.id==='envelope.width').status,'fail');
  const legacy=structuredClone(project);legacy.provenance.kind='typology-concept';
  const prior=evaluateTypeRequirements(profile,legacy);
  assert.equal(prior.checks.find(check=>check.id==='envelope.width').status,'fail');
  assert.equal(prior.checks.find(check=>check.id==='envelope.floorCount').status,'fail');
});

test('large case-study envelopes retain their actual dimensions without relaxing project thresholds',()=>{
  const profile=resolveBuildingProfile({typeId:'workplace.tower',inputs:{width:120,depth:90,floorCount:20,floorHeight:4.2}});
  const project=createProjectForType(profile),report=evaluateTypeRequirements(profile,project);
  assert.equal(project.buildings[0].width,120);
  assert.equal(project.buildings[0].depth,90);
  assert.equal(project.levels.length,20);
  assert.equal(project.levels[19].elevation,79.8);
  assert.equal(project.constraints.maxHeight,45,'example project limits must not be expanded to create a pass');
  assert.equal(report.summary.geometryValid,true);
  for(const key of ['width','depth','floorCount','floorHeight'])assert.equal(report.checks.find(c=>c.id==='envelope.'+key).status,'pass');
  assert.throws(()=>createProjectForType({typeId:'workplace.tower',inputs:{floorCount:40,floorHeight:20}}),/500 m/);
  assert.throws(()=>createProjectForType({typeId:'housing.apartment',inputs:{units:100},mixedUses:[{typeId:'hospitality.hotel',share:.25,inputs:{guestRooms:120}},{typeId:'retail.shop',share:.25,inputs:{tenants:100}},{typeId:'education.primary',share:.25,inputs:{classrooms:80}}]}),/350/);
});

test('medical-dental subtype receives its specialist tasks through the existing project contract',()=>{
  const typeId='healthcare.medical-dental-clinic';
  const p=createProjectForType(resolveBuildingProfile({typeId,inputs:{clinicalRooms:7}}));
  const checks=evaluateTypeRequirements(normalizeBuildingProject(p).designProfile,p).checks;
  for(const id of ['shared-triage','dental-services','instrument-route']){
    assert.equal(checks.find(c=>c.id===typeId+'.task.'+id)?.status,'pending');
    assert.ok(!getBuildingType('healthcare.clinic').tasks.some(t=>t.id===id));
  }
  assert.ok(buildTypeBrief(p.designProfile).includes('牙椅给排水'));
});
