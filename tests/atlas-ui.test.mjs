import test from 'node:test';
import assert from 'node:assert/strict';
import {getBuildingType,resolveBuildingProfile,createProjectForType,evaluateTypeRequirements} from '../dist/core/building-types.js';
import {ARCHITECTURE_CASES} from '../dist/core/architecture-cases.js';
import {createMassingStudy,serializeMassingStudy,massingMesh} from '../dist/core/architecture-massing.js';
import {ATLAS_LAUNCH_KEY,readTypeInputs,stageAtlasProject,parseAtlasStudyFile,updateStudyFromValues,sourceURL} from '../dist/atlas-ui.js';
import {massingViewFaces,projectMassingPlan} from '../dist/atlas-viewer.js';

const inputStrings=type=>Object.fromEntries(type.inputs.map(field=>[field.key,field.type==='boolean'?field.defaultValue:String(field.defaultValue)]));
const memoryStorage=(initial={})=>{const data=new Map(Object.entries(initial));return {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),data};};

test('type forms preserve zero and false, and leave required engineering evidence explicitly pending',()=>{
  const type=getBuildingType('housing.apartment'),raw=inputStrings(type);
  raw.sharedRooms='0';raw.stepFree=false;raw.jurisdiction='';
  const inputs=readTypeInputs(type,raw);
  assert.equal(inputs.sharedRooms,0);assert.equal(inputs.stepFree,false);assert.equal(inputs.jurisdiction,'');
  const profile=resolveBuildingProfile({typeId:type.id,inputs}),evaluation=evaluateTypeRequirements(profile,createProjectForType(profile));
  assert.equal(evaluation.engineeringApproved,false);assert.ok(evaluation.missingInputs.some(item=>item.key==='jurisdiction'));
});

test('blank, fractional and out of range capacity inputs fail instead of silently generating defaults',()=>{
  const type=getBuildingType('education.primary'),raw=inputStrings(type),integerField=type.inputs.find(field=>field.type==='number'&&field.integer);
  assert.throws(()=>readTypeInputs(type,{...raw,[integerField.key]:''}),/请填写/);
  assert.throws(()=>readTypeInputs(type,{...raw,[integerField.key]:'2.5'}),/整数/);
  assert.throws(()=>readTypeInputs(type,{...raw,[integerField.key]:String(integerField.max+1)}),/不能大于/);
  assert.throws(()=>readTypeInputs(type,{...raw,[integerField.key]:'Infinity'}),/有效/);
  const selection=type.inputs.find(field=>field.type==='select');
  if(selection)assert.throws(()=>readTypeInputs(type,{...raw,[selection.key]:'invented-selection'}),/选项无效/);
});

test('case research file round trips retain authoritative provenance and the independent type brief',()=>{
  for(const caseItem of ARCHITECTURE_CASES){
    const study=createMassingStudy(caseItem),before=structuredClone(study),reopened=parseAtlasStudyFile(serializeMassingStudy(study));
    assert.deepEqual(reopened,before);assert.equal(reopened.caseId,caseItem.id);assert.equal(reopened.designProfile.typeId,caseItem.typeId);assert.equal(reopened.provenance.isOriginalBuildingModel,false);
    assert.deepEqual(study,before);
  }
});

test('research edits preserve mixed use, classification axes and case provenance',()=>{
  const profile=resolveBuildingProfile({typeId:'housing.apartment',mixedUses:[{typeId:'retail.shop',share:.25}]});
  const study=createMassingStudy(profile),before=structuredClone(study);
  const edited=updateStudyFromValues(study,{...study.parameters,width:'57',rotation:'30',name:'新社区 · 研究一',strategy:'terraces',wall:'#abc123'});
  assert.equal(edited.parameters.width,57);assert.equal(edited.parameters.rotation,30);assert.equal(edited.name,'新社区 · 研究一');assert.equal(edited.appearance.wall,'#abc123');
  assert.deepEqual(edited.designProfile,study.designProfile);assert.deepEqual(edited.provenance,study.provenance);assert.deepEqual(study,before);
  assert.deepEqual(parseAtlasStudyFile(serializeMassingStudy(edited)),edited);
});

test('invalid edits and malformed files cannot replace a valid in memory research model',()=>{
  const study=createMassingStudy(ARCHITECTURE_CASES[0]),before=structuredClone(study);
  assert.throws(()=>updateStudyFromValues(study,{...study.parameters,width:''}),/请填写/);
  assert.throws(()=>updateStudyFromValues(study,{...study.parameters,levels:'2.7'}),/整数/);
  assert.throws(()=>updateStudyFromValues(study,{...study.parameters,wall:'javascript:alert(1)'}));
  assert.throws(()=>parseAtlasStudyFile('{broken'));
  assert.throws(()=>parseAtlasStudyFile(JSON.stringify({...study,typeId:'invented.unknown',designProfile:null})));
  assert.throws(()=>parseAtlasStudyFile(JSON.stringify({...study,designProfile:{...study.designProfile,typeId:'education.primary'}})),/不一致/);
  assert.deepEqual(study,before);
});

test('launch bridge protects an existing pending request and never touches current building storage',()=>{
  const project=createProjectForType(resolveBuildingProfile({typeId:'education.primary'})),source={kind:'type-template',label:'小学任务书',id:'education.primary'},previous='existing pending request';
  const storage=memoryStorage({[ATLAS_LAUNCH_KEY]:previous,'tensorarchitect-building-project-v1':'existing project'});
  assert.deepEqual(stageAtlasProject(project,source,storage),{requiresConfirmation:true,staged:false});
  assert.equal(storage.getItem(ATLAS_LAUNCH_KEY),previous);
  const staged=stageAtlasProject(project,source,storage,{replace:true,createdAt:'2026-12-06T08:00:00.000Z'});
  assert.equal(staged.staged,true);assert.equal(staged.requiresConfirmation,false);
  const payload=JSON.parse(storage.getItem(ATLAS_LAUNCH_KEY));
  assert.deepEqual(payload.project,project);assert.deepEqual(payload.source,source);assert.equal(payload.schemaVersion,1);
  assert.equal(storage.getItem('tensorarchitect-building-project-v1'),'existing project');
});

test('failed storage writes and invalid projects surface failure before navigation can be reported successful',()=>{
  const project=createProjectForType(resolveBuildingProfile({typeId:'workplace.office'})),source={kind:'type-template',label:'办公',id:'workplace.office'};
  const unavailable={getItem:()=>null,setItem:()=>{throw new Error('Storage unavailable');}};
  assert.throws(()=>stageAtlasProject(project,source,unavailable),/Storage unavailable/);
  const silentFailure={getItem:()=>null,setItem:()=>{}};
  assert.throws(()=>stageAtlasProject(project,source,silentFailure),/没有成功保存/);
  const storage=memoryStorage();
  assert.throws(()=>stageAtlasProject({...project,units:'cm'},source,storage));
  assert.equal(storage.data.size,0);
});

test('case source links accept web sources and reject executable URLs',()=>{
  assert.equal(sourceURL('https://example.org/architecture'),'https://example.org/architecture');
  assert.equal(sourceURL('javascript:alert(1)'),null);assert.equal(sourceURL('data:text/html,test'),null);assert.equal(sourceURL('not a url'),null);
});

test('3D and plan view adapters use exported mesh vertices and preserve top surface depth',()=>{
  const study=createMassingStudy(ARCHITECTURE_CASES.find(item=>item.demo.strategy==='shells')),mesh=massingMesh(study),geometry=massingViewFaces(study);
  assert.equal(geometry.surfaces.length,mesh.faces.length+1);
  assert.equal(geometry.surfaces[0].kind,'site');
  mesh.faces.forEach((face,index)=>{assert.deepEqual(geometry.surfaces[index+1].points,face.indices.map(vertex=>mesh.vertices[vertex]));assert.equal(geometry.surfaces[index+1].fill,face.color);});
  const plan=projectMassingPlan(geometry.surfaces,{width:400,height:300});
  const low=plan.projectPoint([10,10,0]),high=plan.projectPoint([10,10,5]),north=plan.projectPoint([10,15,0]);
  assert.equal(low.x,high.x);assert.equal(low.y,high.y);assert.ok(high.depth>low.depth);assert.ok(north.y<low.y);
  assert.equal(plan.faces.length,geometry.surfaces.length);
});
