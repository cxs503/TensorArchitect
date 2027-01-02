import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../dist/core/building-project.js';
import {enableBimProject,applyBimCommands} from '../dist/core/bim-model.js';
import {listArchitecturalDesignTools,runArchitecturalDesignTool} from '../dist/core/architectural-design.js';

const sample=id=>structuredClone(listArchitecturalDesignTools().find(t=>t.id===id).inputExample);
const run=(id,input=sample(id))=>runArchitecturalDesignTool(id,input);
const near=(actual,expected,tolerance=1e-9)=>assert.ok(Math.abs(actual-expected)<=tolerance*Math.max(1,Math.abs(expected)),actual+' != '+expected);
const project=()=>{const p=createBuildingProject({floorCount:1});p.spaces=[{id:'ROOM1',name:'矩形测试空间',levelId:'L01',programId:null,kind:'office',x:1,y:1,width:5,depth:4,locked:false}];p.walls=[{id:'WALL1',name:'测试墙',levelId:'L01',x1:1,y1:6,x2:11,y2:6,thickness:.2,height:3,kind:'internal',locked:false}];p.openings=[{id:'DOOR1',name:'测试门',wallId:'WALL1',kind:'door',offset:1,width:1,height:2,sill:0,locked:false},{id:'WINDOW1',name:'测试窗',wallId:'WALL1',kind:'window',offset:4,width:2,height:1,sill:1,locked:false}];return normalizeBuildingProject(p);};

test('architectural tool registry is isolated, explicit and has four executable scopes',()=>{
  const tools=listArchitecturalDesignTools();assert.deepEqual(tools.map(t=>t.id),['site.grading','architecture.schedules','architecture.egress','interiors.finishes']);tools[0].inputExample.nodes[0].designZ=100;assert.equal(sample('site.grading').nodes[0].designZ,1);
  for(const id of ['site.grading','architecture.egress','interiors.finishes']){const result=run(id);assert.equal(result.engineeringApproved,false);assert.equal(result.regulatoryComplianceChecked,false);assert.equal(result.readyForConstruction,false);assert.ok(result.tables.every(t=>t.columns.length<=8));}
  assert.throws(()=>run('unknown',{}),/未知/);
});

test('cross-task output unit declarations refer to actual return paths and keep money untyped without currency',()=>{
  const tools=listArchitecturalDesignTools(),get=id=>tools.find(t=>t.id===id).outputUnits;
  assert.equal(get('site.grading')['results.totals.cutM3'],'m³');assert.equal(get('architecture.schedules')['results.rooms.*.occupants'],'person');assert.equal(get('architecture.egress')['results.routes.*.lengthM'],'m');assert.equal(get('interiors.finishes')['results.layers.*.massKg'],'kg');assert.equal(get('interiors.finishes')['results.layers.*.cost'],undefined);
  for(const descriptor of tools){const input=sample(descriptor.id);if(descriptor.id==='architecture.schedules')input.project=project();const result=run(descriptor.id,input);for(const pattern of Object.keys(descriptor.outputUnits)){const pieces=pattern.split('.');function walk(value,i){if(i===pieces.length){assert.ok(value===null||typeof value==='number',pattern+' must identify a numeric or unknown quantity');return;}if(pieces[i]==='*'){assert.ok(Array.isArray(value),pattern+' wildcard must match an array');for(const v of value)walk(v,i+1);}else{assert.ok(value&&Object.hasOwn(value,pieces[i]),pattern+' path missing');walk(value[pieces[i]],i+1);}}walk(result,0);}}
  tools[0].outputUnits['results.totals.cutM3']='wrong';assert.equal(listArchitecturalDesignTools()[0].outputUnits['results.totals.cutM3'],'m³');
  assert.equal(tools.find(t=>t.id==='site.grading').inputPathUnits['nodes.*.designZ'],'m');assert.equal(tools.find(t=>t.id==='architecture.egress').inputPathUnits['criteria.capacityPersonsPerM'],'person/m');assert.equal(tools.find(t=>t.id==='interiors.finishes').inputPathUnits['rooms.*.services.*.requiredClearanceM'],'m');assert.equal(tools.find(t=>t.id==='architecture.schedules').inputPathUnits.project,'project');
});

test('mixed triangular cut and fill is split at zero difference, not netted before integration',()=>{
  const result=run('site.grading').results;near(result.totals.areaM2,50);near(result.totals.cutM3,25/6);near(result.totals.fillM3,125/6);near(result.totals.netFillM3,50/3);near(result.totals.fillM3-result.totals.cutM3,result.totals.netFillM3);
  assert.equal(result.contours.length,1);assert.deepEqual(result.contours[0].segments[0].a,[5,0]);assert.deepEqual(result.contours[0].segments[0].b,[5,5]);near(result.triangles[0].designSlope,.2);assert.equal(result.roads[0].status,'pass');
});

test('constant lifts and inverted signs preserve exact cut-fill identities and orientation invariance',()=>{
  const input=sample('site.grading');input.roads=[];input.contourElevationsM=[];for(const node of input.nodes)node.designZ=2;
  let r=run('site.grading',input).results;near(r.totals.fillM3,100);near(r.totals.cutM3,0);
  for(const node of input.nodes)node.designZ=-2;input.triangles[0].nodeIds.reverse();r=run('site.grading',input).results;near(r.totals.cutM3,100);near(r.totals.fillM3,0);near(r.totals.netFillM3,-100);
});

test('earthwork volumes remain stable under a large coordinate and elevation translation',()=>{
  const input=sample('site.grading'),before=run('site.grading',input).results.totals;for(const n of input.nodes){n.x+=1e7;n.y+=2e7;n.existingZ+=5000;n.designZ+=5000;}input.contourElevationsM=[5000];const after=run('site.grading',input).results.totals;assert.deepEqual(after,before);
});

test('common TIN rejects duplicates, interior overlap and degenerate triangles',()=>{
  let input=sample('site.grading');input.triangles.push({id:'T2',nodeIds:['C','B','A']});assert.throws(()=>run('site.grading',input),/重叠/);
  input=sample('site.grading');input.nodes.push({id:'D',x:2,y:2,existingZ:0,designZ:0,source:'test'},{id:'E',x:3,y:2,existingZ:0,designZ:0,source:'test'},{id:'F',x:2,y:3,existingZ:0,designZ:0,source:'test'});input.triangles.push({id:'inside',nodeIds:['D','E','F']});assert.throws(()=>run('site.grading',input),/重叠/);
  input=sample('site.grading');input.nodes[2].y=0;input.nodes[2].x=20;assert.throws(()=>run('site.grading',input),/退化/);
  input=sample('site.grading');input.nodes[2].x=0;input.nodes[2].y=0;assert.throws(()=>run('site.grading',input),/XY/);
});

test('adjacent triangles share boundaries without duplicate contour segments or duplicate earthwork',()=>{
  const input=sample('site.grading');input.nodes=[{id:'A',x:0,y:0,existingZ:0,designZ:0,source:'test'},{id:'B',x:10,y:0,existingZ:0,designZ:1,source:'test'},{id:'C',x:0,y:10,existingZ:0,designZ:0,source:'test'},{id:'D',x:10,y:10,existingZ:0,designZ:1,source:'test'}];input.triangles=[{id:'T1',nodeIds:['A','B','C']},{id:'T2',nodeIds:['B','D','C']}];input.roads=[];input.contourElevationsM=[.5];const r=run('site.grading',input).results;near(r.totals.areaM2,100);near(r.totals.fillM3,50);assert.equal(r.contours[0].segments.length,2);
  for(const n of input.nodes)n.designZ=0;input.contourElevationsM=[0];const flat=run('site.grading',input).results.contours[0];assert.equal(flat.segments.length,0);assert.deepEqual(flat.flatTriangleIds,['T1','T2']);
});

test('road grade failures are explicit numerical issues, and no factor is assumed',()=>{
  const input=sample('site.grading');input.roads[0].maxAbsoluteGrade=.05;const r=run('site.grading',input);assert.equal(r.status,'requires-correction');assert.equal(r.results.roads[0].status,'fail');assert.equal(r.results.cutFillFactorsApplied,false);near(r.results.roads[0].grade,-.2);
});

test('nonconforming T junctions in a purported common TIN are rejected before integration',()=>{
  const input=sample('site.grading');input.nodes.push({id:'D',x:5,y:5,existingZ:0,designZ:10,source:'test'},{id:'E',x:10,y:10,existingZ:0,designZ:0,source:'test'});input.triangles.push({id:'T2',nodeIds:['B','E','D']});assert.throws(()=>run('site.grading',input),/共同三角网/);
});

test('architectural schedules derive actual room and opening dimensions with unknowns kept null',()=>{
  const input=sample('architecture.schedules');input.project=project();const before=JSON.stringify(input.project),r=run('architecture.schedules',input);assert.equal(JSON.stringify(input.project),before);near(r.results.rooms[0].areaM2,20);near(r.results.rooms[0].modelStructuralClearHeightM,3.35);assert.equal(r.results.rooms[0].occupants,null);assert.equal(r.results.totals.roomsWithoutOccupants,1);const door=r.results.openings.find(o=>o.id==='DOOR1'),window=r.results.openings.find(o=>o.id==='WINDOW1');near(door.widthM,1);near(door.heightM,2);near(window.widthM,2);near(window.heightM,1);assert.equal(door.fireRatingMinutes,null);assert.equal(r.status,'requires-review');
});

test('architectural metadata references are strict and actual low headroom produces correction',()=>{
  const input=sample('architecture.schedules');input.project=project();input.roomData=[{objectId:'ROOM1',use:'输入用途',occupants:20,requiredClearHeightM:3.5,source:'test'}];let r=run('architecture.schedules',input);assert.equal(r.results.rooms[0].heightStatus,'fail');assert.equal(r.status,'requires-correction');input.roomData[0].objectId='DOOR1';assert.throws(()=>run('architecture.schedules',input),/空间/);input.roomData=[];input.openingData=[{objectId:'ROOM1',code:'M1',source:'test'}];assert.throws(()=>run('architecture.schedules',input),/门或窗/);
});

test('demolished openings are excluded rather than included in new work quantities',()=>{
  const input=sample('architecture.schedules');input.project=applyBimCommands(enableBimProject(project()),[{op:'add',collection:'assignments',value:{objectId:'DOOR1',phase:'demolished'}}]);const r=run('architecture.schedules',input);assert.equal(r.results.totals.doorCount,0);assert.equal(r.results.totals.windowCount,1);
});

test('egress shortest paths combine edge lengths and check supplied widths and assigned capacity',()=>{
  const r=run('architecture.egress');assert.equal(r.results.routes[0].lengthM,10);assert.deepEqual(r.results.routes[0].pathNodes,['ROOM','J','EXIT']);assert.deepEqual(r.results.routes[0].pathEdges,['D','C']);assert.equal(r.results.routes[0].minimumWidthM,1.2);assert.equal(r.results.numericChecksPassed,true);assert.equal(r.results.independentExitPathsVerified,false);assert.equal(r.results.evacuationTimeCalculated,false);assert.equal(r.results.capacities.find(c=>c.id==='EXIT').assignedPersons,20);
});

test('egress respects closed and directed edges and does not serialize Infinity',()=>{
  let input=sample('architecture.egress');input.edges[1].available=false;let r=run('architecture.egress',input);assert.equal(r.results.routes[0].status,'unreachable');assert.equal(r.results.routes[0].lengthM,null);assert.equal(r.results.unreachableOccupants,20);assert.equal(r.results.numericChecksPassed,false);
  input=sample('architecture.egress');input.edges[0].direction='forward';input.edges[0].from='J';input.edges[0].to='ROOM';r=run('architecture.egress',input);assert.equal(r.results.routes[0].status,'unreachable');assert.ok(!JSON.stringify(r).includes('Infinity'));
});

test('shared egress edge accumulates separate origins and fails capacity even if each route length passes',()=>{
  const input=sample('architecture.egress');input.nodes.push({id:'ROOM2',label:'第二房间',kind:'room',x:0,y:5,occupants:50,source:'test'});input.edges.push({id:'D2',from:'ROOM2',to:'J',lengthM:7,widthM:1.2,direction:'both',available:true,source:'test'});const r=run('architecture.egress',input);assert.ok(r.results.routes.every(v=>v.status==='pass'));assert.equal(r.results.capacities.find(v=>v.id==='EXIT').assignedPersons,70);assert.equal(r.results.capacities.find(v=>v.id==='EXIT').status,'fail');assert.equal(r.results.numericChecksPassed,false);
});

test('explicit exit assignment is preserved and reachable counts do not imply route independence',()=>{
  const input=sample('architecture.egress');input.nodes.push({id:'EXIT2',label:'第二出口',kind:'exit',x:12,y:5,clearWidthM:1.3,source:'test'});input.edges.push({id:'C2',from:'J',to:'EXIT2',lengthM:8,widthM:1.3,direction:'both',available:true,source:'test'});input.assignments=[{originId:'ROOM',exitId:'EXIT2'}];input.criteria.minimumReachableExits=2;const r=run('architecture.egress',input);assert.equal(r.results.routes[0].selectedExitId,'EXIT2');near(r.results.routes[0].lengthM,14);assert.equal(r.results.routes[0].reachableExitCount,2);assert.equal(r.results.independentExitPathsVerified,false);
});

test('safe exits are terminal nodes and cannot inflate reachable exit counts through another exit',()=>{
  const input=sample('architecture.egress');input.nodes.push({id:'EXIT2',label:'第二出口',kind:'exit',x:14,y:0,clearWidthM:1.2,source:'test'});input.edges.push({id:'AFTER-EXIT',from:'EXIT',to:'EXIT2',lengthM:4,widthM:1.2,direction:'both',available:true,source:'test'});let r=run('architecture.egress',input);assert.equal(r.results.routes[0].reachableExitCount,1);input.assignments=[{originId:'ROOM',exitId:'EXIT2'}];r=run('architecture.egress',input);assert.equal(r.results.routes[0].status,'unreachable');
});

test('finish quantities deduct openings and multiply explicit material thickness and waste once',()=>{
  const r=run('interiors.finishes'),room=r.results.rooms[0],m=r.results.materials[0];near(room.areaM2,20);near(room.perimeterM,18);near(room.wallGrossM2,54);near(room.openingDeductionM2,2);near(room.wallNetM2,52);near(room.clearHeightM,3);near(m.netVolumeM3,.92);near(m.orderVolumeM3,.966);near(m.massKg,966);near(m.cost,96.6);near(m.embodiedKgCO2e,193.2);assert.equal(r.results.clearances[0].status,'pass');
});

test('overlapping opening rectangles are deducted by union and never twice',()=>{
  const input=sample('interiors.finishes');input.rooms[0].openings.push({id:'O2',ringIndex:0,edgeIndex:0,offsetM:1.5,widthM:1,bottomM:1,heightM:2,source:'test'});const r=run('interiors.finishes',input);near(r.results.rooms[0].openingDeductionM2,3.5);near(r.results.rooms[0].wallNetM2,50.5);assert.ok(r.issues.some(i=>i.id==='overlapping-openings-R1'));
});

test('opening portions above the finished ceiling are not deducted from visible wall finish',()=>{
  const input=sample('interiors.finishes');input.rooms[0].openings[0].bottomM=2.5;input.rooms[0].openings[0].heightM=1;const r=run('interiors.finishes',input);near(r.results.rooms[0].openingDeductionM2,.5);near(r.results.rooms[0].wallNetM2,53.5);
});

test('interior holes reduce floor area, add their wall boundary and preserve actual diagram geometry',()=>{
  const input=sample('interiors.finishes');input.rooms[0].holes=[[[2,1],[3,1],[3,2],[2,2]]];const r=run('interiors.finishes',input);near(r.results.rooms[0].areaM2,19);near(r.results.rooms[0].perimeterM,22);near(r.results.rooms[0].wallNetM2,64);assert.equal(r.diagrams[0].lines.length,8);assert.equal(r.diagrams[0].units,'m');
});

test('interior polygon validity rejects self crossing, boundary touch and nested overlapping holes',()=>{
  let input=sample('interiors.finishes');input.rooms[0].profile=[[0,0],[5,4],[5,0],[0,4]];assert.throws(()=>run('interiors.finishes',input),/自交/);
  input=sample('interiors.finishes');input.rooms[0].holes=[[[0,1],[1,1],[1,2],[0,2]]];assert.throws(()=>run('interiors.finishes',input),/孔洞/);
  input=sample('interiors.finishes');input.rooms[0].holes=[[[1,1],[4,1],[4,3],[1,3]],[[2,1.5],[3,1.5],[3,2],[2,2]]];assert.throws(()=>run('interiors.finishes',input),/孔洞/);
});

test('interior model association checks actual space and reports area mismatch without claiming equivalence',()=>{
  const input=sample('interiors.finishes');input.project=project();input.rooms[0].spaceId='ROOM1';let r=run('interiors.finishes',input);assert.equal(r.results.geometryEquivalenceVerified,false);assert.equal(r.issues.length,0);input.rooms[0].profile[1][0]=6;input.rooms[0].profile[2][0]=6;r=run('interiors.finishes',input);assert.ok(r.issues.some(i=>i.id==='finish-space-area-R1'&&i.severity==='error'));input.rooms[0].spaceId='DOOR1';assert.throws(()=>run('interiors.finishes',input),/有效空间/);
});

test('interior unknown cost/carbon remains null and ceiling service conflicts require correction',()=>{
  const input=sample('interiors.finishes');input.materials[0].unitCostPerM3=null;input.materials[0].densityKgM3=null;input.rooms[0].services[0].bottomElevationM=2.9;input.rooms[0].services[0].topElevationM=3.7;const r=run('interiors.finishes',input);assert.equal(r.results.materials[0].cost,null);assert.equal(r.results.materials[0].massKg,null);assert.equal(r.results.materials[0].embodiedKgCO2e,null);assert.equal(r.results.unknownMaterialCostCount,1);assert.equal(r.results.clearances[0].status,'fail');assert.equal(r.status,'requires-correction');
});

test('duplicate identities, invalid references, invalid units and negative dimensions are rejected',()=>{
  for(const id of ['site.grading','architecture.egress','interiors.finishes']){const input=sample(id);input.units='mm';assert.throws(()=>run(id,input),/单位/);}
  let input=sample('interiors.finishes');input.rooms[0].openings.push(structuredClone(input.rooms[0].openings[0]));assert.throws(()=>run('interiors.finishes',input),/ID 重复/);
  input=sample('interiors.finishes');input.finishes[0].layers[0].thicknessM=-1;assert.throws(()=>run('interiors.finishes',input));
  input=sample('architecture.egress');input.edges[0].to='missing';assert.throws(()=>run('architecture.egress',input),/已有/);
  input=sample('site.grading');input.triangles[0].nodeIds[2]='missing';assert.throws(()=>run('site.grading',input),/已有/);
});

test('JSON boundary rejects accessors, sparse arrays, cycles, prototype keys and nonfinite numbers without invoking code',()=>{
  let invoked=0;const access=sample('site.grading');Object.defineProperty(access.nodes[0],'designZ',{get(){invoked++;return 1;},enumerable:true});assert.throws(()=>run('site.grading',access),/访问器/);assert.equal(invoked,0);
  const sparse=sample('site.grading');delete sparse.nodes[1];assert.throws(()=>run('site.grading',sparse),/稀疏/);
  const cycle=sample('site.grading');cycle.basis.note=cycle;assert.throws(()=>run('site.grading',cycle),/循环/);
  const proto=JSON.parse('{"__proto__":{"x":1}}');assert.throws(()=>run('site.grading',proto),/原型/);
  const nonfinite=sample('site.grading');nonfinite.nodes[0].designZ=Infinity;assert.throws(()=>run('site.grading',nonfinite),/非有限/);
});


function sourceFootprintFixture(){
 return {basis:{source:'Synthetic source footprint; not a building design'},units:'m',project:null,roomData:[],openingData:[],sourceFootprint:{id:'SYN-R1',name:'Synthetic room',levelId:'L1',profile:[[0,0],[6,0],[6,4],[4,4],[4,2],[0,2]],holes:[[[.5,.5],[1.5,.5],[1.5,1.5],[.5,1.5]]],sourceId:'synthetic-footprint',sourceSHA256:'a'.repeat(64),boundaryHandles:['10','11','12','13'],labelHandles:['20'],annotationHandle:'21',annotationAreaM2:15,reviewStatus:'area-correlated'}};
}

test('source footprint schedules recompute concave profiles and holes without inventing height or BIM',()=>{
 const f=sourceFootprintFixture(),before=structuredClone(f),result=run('architecture.schedules',f),row=result.results.rooms[0];
 assert.deepEqual(f,before);near(row.measuredAreaM2,15);near(row.areaM2,15);near(row.perimeterM,24);assert.equal(row.modelStructuralClearHeightM,null);assert.equal(result.results.projectId,null);assert.equal(result.results.sourceBytesVerified,false);assert.equal(result.results.geometryEquivalenceVerified,false);assert.equal(result.results.areaEligibleForProvisionalBinding,true);assert.equal(result.engineeringApproved,false);
 const reversed=sourceFootprintFixture();reversed.sourceFootprint.profile.reverse();reversed.sourceFootprint.holes[0].reverse();near(run('architecture.schedules',reversed).results.rooms[0].areaM2,15);
 const translated=sourceFootprintFixture();for(const ring of [translated.sourceFootprint.profile,...translated.sourceFootprint.holes])for(const pt of ring){pt[0]+=100000;pt[1]-=200000;}near(run('architecture.schedules',translated).results.rooms[0].areaM2,15);
});
test('source footprint conflicts and missing review retain measured area while rejecting downstream area',()=>{
 for(const change of [{annotationAreaM2:17},{annotationAreaM2:null,annotationHandle:null},{reviewStatus:'pending'}]){
  const f=sourceFootprintFixture();Object.assign(f.sourceFootprint,change);const result=run('architecture.schedules',f);
  assert.equal(result.status,'requires-correction');near(result.results.rooms[0].measuredAreaM2,15);assert.equal(result.results.rooms[0].areaM2,null);assert.deepEqual(result.quantities,[]);
 }
});
test('source footprint rejects invalid topology, sources, units and mixed model mode',()=>{
 const edits=[f=>f.sourceFootprint.profile=[[0,0],[4,4],[0,4],[4,0]],f=>f.sourceFootprint.holes=[[[5,3],[7,3],[7,3.5],[5,3.5]]],f=>f.sourceFootprint.holes=[[[0,0],[1,0],[1,1],[0,1]]],f=>f.sourceFootprint.boundaryHandles=[],f=>f.sourceFootprint.sourceSHA256='bad',f=>f.sourceFootprint.annotationHandle='20',f=>f.units='mm',f=>f.project={}];
 for(const edit of edits){const f=sourceFootprintFixture();edit(f);assert.throws(()=>run('architecture.schedules',f));}
});

// Integration: include merged specialist regressions in the existing root gate.
import './interiors/wall-finish-detail.test.mjs';

import './interiors/room-horizontal-finishes.test.mjs';

// Register room-wall substrate review in the normal root regression chain.
import "./interiors/room-wall-boundary.test.mjs";
import './cost/room-wall-finish-budget.test.mjs';
import './interiors/authored-combined-room-finish.test.mjs';
import './interiors/authored-joint-combined-room-finish.test.mjs';
import './interiors/authored-multilevel-finish.test.mjs';
import './interiors/authored-room-finish-snapshot.test.mjs';
import './interiors/authored-room-oblique-isolation.test.mjs';
import './interiors/authored-shared-door-finish.test.mjs';
import './interiors/reviewed-floor-finish-handoff.test.mjs';

// Integration: recovered same-revision authored finish/duct coordination in the normal root gate.
import './mep-layout/authored-finish-duct-coordination.test.mjs';

import './mep-layout/authored-ceiling-terminal.test.mjs';
import './mep-layout/authored-ceiling-round-maintenance.test.mjs';
import './mep-layout/ceiling-maintenance-views.test.mjs';

import './interiors/window-finish-revision.test.mjs';

// Register merged selected polygon shared finish coordination in the normal architectural gate.
import './interiors/polygon-shared-finish.test.mjs';

// Include the merged specialist suite in the normal root regression gate.
import './interiors/stair-stone-source.test.mjs';

// Register the measured material-section DXF regression in the architectural root gate.
import './interiors/finish-material-section-dimensions.test.mjs';

// Register specialist grouped finish price comparability in the root regression gate.
import './cost/grouped-finish-price-review.test.mjs';
