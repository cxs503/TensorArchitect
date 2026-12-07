import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {createBuildingProject,normalizeBuildingProject,applyBuildingCommands,reconfigureBuildingLayout,saveBuildingVersion,restoreBuildingVersion,buildingProjectKey} from '../dist/core/building-project.js';
import {serializeBuildingProject,parseBuildingProject,buildingMesh} from '../dist/core/building-io.js';
import {openBuildingLibrary} from '../dist/core/building-library.js';
import {enableBimProject,createBimProject,createBimDemoProject,applyBimCommands,listBimObjects,getBimObject,bimQuantities,runBimChecks,createBimIssueFromClash,compareBimProjects,exportBimQuantitiesCSV,exportBimScheduleCSV,exportBimOBJ} from '../dist/core/bim-model.js';

const box=(id='TEST-BOX')=>({id,name:'测试设备',category:'equipment',levelId:'L01',geometry:{kind:'box',x:5,y:5,z:1,width:2,depth:3,height:4,rotation:0}});
const material={id:'TEST-MAT',name:'测试材料',color:'#abc123',density:10,unitCost:20,carbonFactor:2,description:'明确测试输入'};
const fixture=()=>{const p=createBimProject();p.spaces=[];p.walls=[];p.openings=[];return normalizeBuildingProject(p);};
const near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);

test('BIM schema migration is explicit, schema1 and old snapshots remain byte-equivalent canonical data',()=>{
  const old=saveBuildingVersion(createBuildingProject(),'原始建筑');const bytes=serializeBuildingProject(old),upgraded=enableBimProject(old);
  assert.equal(upgraded.schemaVersion,2);assert.equal(upgraded.revision,old.revision+1);assert.equal(upgraded.versions[0].snapshot.schemaVersion,1);
  assert.deepEqual(parseBuildingProject(serializeBuildingProject(upgraded)),upgraded);assert.equal(serializeBuildingProject(old),bytes);assert.equal('bim'in normalizeBuildingProject(old),false);
  assert.throws(()=>normalizeBuildingProject({...old,bim:upgraded.bim}),/schemaVersion/);assert.throws(()=>normalizeBuildingProject({...upgraded,bim:undefined}),/schemaVersion/);
  assert.notEqual(buildingProjectKey(old),buildingProjectKey(upgraded));assert.notEqual(createBimProject().id,createBimProject().id);
  assert.equal(createBimDemoProject({id:'explicit-model-id'}).id,'explicit-model-id');
});

test('BIM strict schema rejects unknown fields, invalid references, type category, system mismatch and duplicate identities',()=>{
  const p=createBimDemoProject();
  for(const change of [p=>{p.bim.magic=1;},p=>{p.bim.elements[0].geometry.width=Infinity;},p=>{p.bim.elements[0].levelId='missing';},p=>{p.bim.elements[0].typeId='TYPE-PIPE';},p=>{p.bim.elements.find(e=>e.category==='pipe').systemId='SYS-POWER';},p=>{p.bim.materials[0].id=p.walls[0].id;},p=>{p.bim.assignments.push(structuredClone(p.bim.assignments[0]));},p=>{p.bim.types[0].properties.push(structuredClone(p.bim.types[0].properties[0]));}]){const copy=structuredClone(p);change(copy);assert.throws(()=>normalizeBuildingProject(copy));}
});

test('BIM base layout reconfiguration checks references after regeneration and preserves metadata atomically',()=>{
  const p=createBimDemoProject(),updated=reconfigureBuildingLayout(p,{buildingUpdates:[{id:'B01',changes:{x:13}}]});assert.equal(updated.schemaVersion,2);assert.deepEqual(updated.bim,p.bim);assert.equal(updated.buildings[0].x,13);assert.equal(p.buildings[0].x,12);
});

test('BIM edits are atomic, optimistic and do not silently cascade reference deletions',()=>{
  const p=applyBimCommands(fixture(),[{op:'add',collection:'materials',value:material},{op:'add',collection:'elements',value:{...box(),materialId:material.id}}]);const original=serializeBuildingProject(p);
  assert.throws(()=>applyBimCommands(p,[{op:'update',collection:'elements',id:'TEST-BOX',changes:{name:'应回滚'}},{op:'remove',collection:'materials',id:material.id}]),/不存在/);
  assert.equal(serializeBuildingProject(p),original);assert.throws(()=>applyBimCommands(p,[{op:'remove',collection:'elements',id:'TEST-BOX'}],{expectedRevision:p.revision-1}),/过期/);
  const next=applyBimCommands(p,[{op:'remove',collection:'elements',id:'TEST-BOX'},{op:'remove',collection:'materials',id:material.id}],{expectedRevision:p.revision});assert.equal(next.revision,p.revision+1);assert.equal(next.bim.elements.length,0);
});

test('BIM property inheritance overrides only the matching set/name, and metadata references are explicit',()=>{
  let p=fixture();p=applyBimCommands(p,[{op:'add',collection:'materials',value:material},{op:'add',collection:'types',value:{id:'T',name:'设备类型',category:'equipment',materialId:material.id,properties:[{set:'Identity',name:'Code',type:'text',value:'TYPE',unit:''},{set:'Performance',name:'Capacity',type:'number',value:10,unit:'kW'}],classification:{system:'测试分类',code:'01',name:'设备'}}},{op:'add',collection:'elements',value:{...box(),typeId:'T',properties:[{set:'Identity',name:'Code',type:'text',value:'INSTANCE',unit:''},{set:'Identity',name:'Reviewed',type:'boolean',value:false,unit:''}]}}]);
  const object=getBimObject(p,'TEST-BOX');assert.equal(object.materialId,material.id);assert.equal(object.classification.code,'01');assert.equal(object.properties.length,3);assert.equal(object.properties.find(p=>p.name==='Code').value,'INSTANCE');assert.equal(object.properties.find(p=>p.name==='Capacity').value,10);assert.equal(object.properties.find(p=>p.name==='Reviewed').value,false);
  const row=bimQuantities(p).rows.find(r=>r.id==='TEST-BOX');near(row.netVolume,24);near(row.mass,240);near(row.cost,480);near(row.carbon,480);
});

test('BIM quantities subtract actual opening union and cell interfaces, and omit spaces from material totals',()=>{
  let p=fixture();p.walls=[{id:'W',name:'带门墙',levelId:'L01',x1:1,y1:1,x2:11,y2:1,thickness:.2,height:3,kind:'internal',locked:false}];p.openings=[{id:'D',name:'门',wallId:'W',kind:'door',offset:1,width:2,height:2,sill:0,locked:false}];p=normalizeBuildingProject(p);
  const wall=getBimObject(p,'W');near(wall.quantities.grossVolume,6);near(wall.quantities.netVolume,5.2);near(wall.quantities.area,26);near(wall.quantities.surfaceArea,58);
  const demo=createBimDemoProject(),report=bimQuantities(demo);const spaces=report.rows.filter(r=>r.category==='space');assert.ok(spaces.length);assert.ok(spaces.every(r=>!r.physical&&r.mass===null&&r.cost===null));near(report.totals.netVolume,report.rows.filter(r=>r.physical).reduce((n,r)=>n+r.netVolume,0));assert.ok(report.totals.unpricedCount>0);
});

test('BIM null, zero price and missing density have distinct cost/mass/carbon meaning',()=>{
  let p=applyBimCommands(fixture(),[{op:'add',collection:'materials',value:{...material,unitCost:0,density:null}},{op:'add',collection:'elements',value:{...box(),materialId:material.id}}]);let row=bimQuantities(p).rows.find(r=>r.id==='TEST-BOX');assert.equal(row.cost,0);assert.equal(row.mass,null);assert.equal(row.carbon,null);
  p=applyBimCommands(p,[{op:'update',collection:'materials',id:material.id,changes:{unitCost:null,density:0}}]);row=bimQuantities(p).rows.find(r=>r.id==='TEST-BOX');assert.equal(row.cost,null);assert.equal(row.mass,0);assert.equal(row.carbon,0);
});

test('BIM locks protect elements, inherited type/material mutations and parent coordinate edits',()=>{
  let p=applyBimCommands(fixture(),[{op:'add',collection:'materials',value:material},{op:'add',collection:'elements',value:{...box(),materialId:material.id,locked:true}}]);
  assert.throws(()=>applyBimCommands(p,[{op:'update',collection:'elements',id:'TEST-BOX',changes:{name:'改名'}}]),/锁定/);
  assert.throws(()=>applyBimCommands(p,[{op:'update',collection:'materials',id:material.id,changes:{density:100}}]),/锁定/);
  assert.throws(()=>applyBuildingCommands(p,[{op:'update',collection:'levels',id:'L01',changes:{elevation:.5}}]),/锁定/);
  assert.throws(()=>applyBimCommands(p,[{op:'update',collection:'elements',id:'TEST-BOX',changes:{locked:false}}]),/锁定状态/);
  p=applyBimCommands(p,[{op:'update',collection:'elements',id:'TEST-BOX',changes:{locked:false,name:'显式解锁改名'}}],{allowUnlock:true});assert.equal(p.bim.elements[0].name,'显式解锁改名');
  p.levels[0].locked=true;p=normalizeBuildingProject(p);assert.throws(()=>applyBimCommands(p,[{op:'update',collection:'elements',id:'TEST-BOX',changes:{locked:false,name:'不可绕过父级'}}],{allowUnlock:true}),/锁定/);
});

test('BIM parent locks refuse added/migrated children and hosted door metadata inherits wall lock',()=>{
  let p=createBimProject();p.levels[0].locked=true;p=normalizeBuildingProject(p);
  assert.throws(()=>applyBimCommands(p,[{op:'add',collection:'elements',value:box()}]),/锁定/);
  p=applyBimCommands(p,[{op:'add',collection:'elements',value:{...box(),levelId:'L02'}}]);assert.throws(()=>applyBimCommands(p,[{op:'update',collection:'elements',id:'TEST-BOX',changes:{levelId:'L01'}}]),/锁定/);
  p=createBimProject();const door=p.openings.find(o=>o.kind==='door'),host=p.walls.find(w=>w.id===door.wallId);host.locked=true;p=normalizeBuildingProject(p);assert.equal(getBimObject(p,door.id).locked,true);
  assert.throws(()=>applyBimCommands(p,[{op:'add',collection:'assignments',value:{objectId:door.id,phase:'demolished'}}]),/锁定/);
});

test('BIM derived slab replacement is explicit and cannot break stair host or referenced metadata',()=>{
  let p=createBimDemoProject();const lower=p.levels[0].id,top=p.levels.at(-1).id;
  assert.throws(()=>applyBimCommands(p,[{op:'suppress',id:'slab-'+lower,value:true}]),/承载楼梯|属性分配/);
  assert.throws(()=>applyBimCommands(p,[{op:'suppress',id:'slab-'+top,value:true}]),/属性分配/);
  p=applyBimCommands(p,[{op:'remove',collection:'assignments',id:'slab-'+top},{op:'suppress',id:'slab-'+top,value:true}]);assert.equal(buildingMesh(p).objects.some(o=>o.id==='slab-'+top),false);assert.equal(listBimObjects(p).some(o=>o.id==='slab-'+top),false);
  p=applyBimCommands(p,[{op:'suppress',id:'slab-'+top,value:false}]);assert.ok(getBimObject(p,'slab-'+top));
});

test('BIM references support valid derived IDs longer than authored IDs without truncation',()=>{
  let p=createBimProject(),old=p.levels.at(-1).id,long='L'+('9'.repeat(79));p.levels.at(-1).id=long;for(const kind of ['spaces','walls'])for(const o of p[kind])if(o.levelId===old)o.levelId=long;p=normalizeBuildingProject(p);
  p=applyBimCommands(p,[{op:'add',collection:'assignments',value:{objectId:'slab-'+long,properties:[{set:'Identity',name:'Note',type:'text',value:'派生 ID 保真',unit:''}]}}]);assert.equal(p.bim.assignments[0].objectId.length,85);assert.equal(getBimObject(p,'slab-'+long).properties[0].value,'派生 ID 保真');
});

test('BIM clash becomes a linked issue once, status/comment persist, referenced deletion is refused',()=>{
  let p=applyBimCommands(fixture(),[{op:'add',collection:'elements',value:box('A')},{op:'add',collection:'elements',value:{...box('B'),geometry:{...box().geometry,x:6}}}]);
  const collision=runBimChecks(p,{clearance:0}).clashes.find(c=>[c.aId,c.bId].includes('A')&&[c.aId,c.bId].includes('B'));assert.ok(collision);assert.equal(collision.kind,'hard');p=createBimIssueFromClash(p,collision);const issue=p.bim.issues[0];assert.equal(createBimIssueFromClash(p,collision).bim.issues.length,1);
  p=applyBimCommands(p,[{op:'update',collection:'issues',id:issue.id,changes:{status:'resolved',comments:[{id:'C1',author:'测试者',text:'已复核连接',createdAt:issue.createdAt}]}}]);assert.equal(parseBuildingProject(serializeBuildingProject(p)).bim.issues[0].status,'resolved');assert.throws(()=>applyBimCommands(p,[{op:'remove',collection:'elements',id:'A'}]),/问题引用/);
  const report=runBimChecks(p,{maxPairs:0});assert.equal(report.summary.truncated,true);assert.ok(report.checks.some(c=>c.code==='bim-budget'));assert.equal(report.summary.engineeringApproved,false);
});

test('BIM versions capture all model information and field/quantity diff tracks actual edited solids',()=>{
  let p=applyBimCommands(fixture(),[{op:'add',collection:'elements',value:box()}]);p=saveBuildingVersion(p,'建模起点');const before=structuredClone(p);
  p=applyBimCommands(p,[{op:'update',collection:'elements',id:'TEST-BOX',changes:{geometry:{...box().geometry,height:5}}}]);const diff=compareBimProjects(before,p);assert.equal(diff.summary.modified,1);assert.ok(diff.modified[0].fields.includes('geometry'));near(diff.quantityDelta.netVolume,6);
  const restored=restoreBuildingVersion(p,p.versions[0].id);assert.deepEqual(restored.bim,before.bim);assert.equal(compareBimProjects(before,restored).summary.modified,0);
});

test('BIM difference detects changed host Boolean geometry even if bounds and all quantities are equal',()=>{
  let p=fixture();p.walls=[{id:'W',name:'墙',levelId:'L01',x1:1,y1:1,x2:11,y2:1,thickness:.5,height:3,kind:'internal',locked:false}];p.openings=[{id:'D',name:'门',wallId:'W',kind:'door',offset:1,width:2,height:2,sill:0,locked:false}];p=normalizeBuildingProject(p);
  const changed=applyBuildingCommands(p,[{op:'update',collection:'openings',id:'D',changes:{offset:5}}]);assert.deepEqual(getBimObject(p,'W').quantities,getBimObject(changed,'W').quantities);const diff=compareBimProjects(p,changed);assert.ok(diff.modified.some(o=>o.id==='W'&&o.fields.includes('geometry')));assert.ok(diff.modified.some(o=>o.id==='D'));
});

test('BIM schedules escape spreadsheet formulas and OBJ contains real additional components',()=>{
  const p=applyBimCommands(fixture(),[{op:'add',collection:'elements',value:{...box(),name:' =HYPERLINK("bad")'}}]);
  assert.match(exportBimScheduleCSV(p),/'=HYPERLINK/);assert.match(exportBimQuantitiesCSV(p),/'=HYPERLINK/);const obj=exportBimOBJ(p);assert.match(obj,/g TEST-BOX/);assert.ok(obj.split('\n').filter(s=>s.startsWith('v ')).length>=24);assert.match(obj,/metre; Z up/);
});

test('BIM project library roundtrips the extension and preserves concurrent revision safety and complete histories',async t=>{
  const indexedDB=new IDBFactory(),name='bim-persistence',a=await openBuildingLibrary({indexedDB,name}),b=await openBuildingLibrary({indexedDB,name});t.after(()=>{a.close();b.close();});
  const project=createBimDemoProject(),created=await a.create(project);assert.deepEqual((await b.get(created.id)).project.bim,project.bim);
  const edited=applyBimCommands(project,[{op:'update',collection:'elements',id:project.bim.elements[0].id,changes:{description:'已保存的BIM属性'}}]);await a.save(created.id,edited,{expectedRevision:1});await assert.rejects(b.save(created.id,project,{expectedRevision:1}),e=>e.code==='REVISION_CONFLICT');
  assert.deepEqual((await b.get(created.id)).project.bim,edited.bim);assert.deepEqual((await a.getRevision(created.id,1)).project.bim,project.bim);const restored=await a.restore(created.id,1,{expectedRevision:2});assert.deepEqual(restored.project.bim,project.bim);assert.equal((await a.revisions(created.id)).length,3);
});
