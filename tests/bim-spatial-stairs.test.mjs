import test from 'node:test';
import assert from 'node:assert/strict';
import {createIntegratedBimProject} from '../dist/core/bim-integrated-example.js';
import {normalizeBuildingProject} from '../dist/core/building-project.js';
import {buildSpatialRoutes,checkSpatialRequirements} from '../dist/core/bim-rules-spatial.js';
import {deriveStairGeometry} from '../dist/core/building-stairs.js';
import {stairFixture} from './stair-fixtures.mjs';
import {renderEngineeringResults} from '../dist/bim-engineering-results.js';

const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-7,`${actual} != ${expected}`);
const thresholds={source:'指定软件校核输入，不引述法定阈值',region:'测试模型',effectiveDate:'2026-12-06',minDoorWidth:.9,minCorridorWidth:1.2,maxTravelDistance:30,minStairWidth:1.2,minStairHeadroom:2,maxRiserHeight:.175,minTreadDepth:.28};
const calculate=p=>checkSpatialRequirements(p,{spatial:buildSpatialRoutes(p,{exitDoorIds:['A0-D0'],thresholds})});

test('integrated half-turn routes follow 22 physical risers, 20 treads, actual landings and cut floor slabs',()=>{
  const p=createIntegratedBimProject(),r=checkSpatialRequirements(p);assert.equal(r.summary.stairs,2);assert.equal(r.summary.starts,6);assert.equal(r.summary.reachable,6);assert.deepEqual(r.disconnectedLevelIds,[]);assert.equal(r.engineeringApproved,false);assert.equal(r.regulatoryComplianceChecked,false);
  for(const s of r.stairs){assert.equal(s.riserCount,22);near(s.riserHeight,3.6/22);near(s.treadDepth,.28);near(s.clearWidth,1.2);near(s.headroom,2.2);near(s.length,22*(3.6/22)+20*.28+.6+1.3+.6);assert.equal(s.path.slice(1).filter((p,i)=>Math.abs(p[2]-s.path[i][2])>1e-8).length,22);assert.equal(s.path.slice(1).filter((p,i)=>Math.abs(p[2]-s.path[i][2])<1e-8).length,23);assert.ok(['A0-S','A1-S'].includes(s.slabId));}
  near(r.routes.find(v=>v.spaceId==='A0-R').distance,17.529323273046906);near(r.routes.find(v=>v.spaceId==='A1-R').distance,38.62565231503161);near(r.routes.find(v=>v.spaceId==='A2-R').distance,51.625652315031616);
  // The geometric connection is valid; the explicitly retained 30 m example
  // requirement fails at three starts. The calculation must preserve that result.
  assert.equal(r.status,'failed');assert.equal(r.results.filter(v=>v.status==='fail'&&v.requirementId==='TRAVEL-DISTANCE').length,3);assert.equal(r.diagnostics.length,0);
  const html=renderEngineeringResults({projectId:p.id,projectRevision:p.revision,spatial:r},{section:'spatial'});for(const text of ['已核实几何的跨层楼梯','逐级楼梯路线展开','A0-S','11.7','38.626','51.626'])assert.ok(html.includes(text),text);
});

test('true straight flights connect both north-south and east-west landings without crossing slab solids',()=>{
  for(const settings of [{width:1.4,depth:9,sides:['south','north']},{width:9,depth:1.4,sides:['west','east']}]){
    let p=stairFixture(settings);const lower=p.spaces[0],upper=p.spaces[1];p.walls.find(w=>w.id===p.openings[0].wallId).kind='external';
    p.spaces.push({...upper,id:'UPPER-ROOM',name:'上层已建模接入空间',kind:'circulation',x:settings.sides[1]==='east'?upper.x+upper.width+.2:upper.x,y:settings.sides[1]==='north'?upper.y+upper.depth+.2:upper.y,width:settings.sides[1]==='east'?2:upper.width,depth:settings.sides[1]==='north'?2:upper.depth});p=normalizeBuildingProject(p);
    const s=buildSpatialRoutes(p,{exitDoorIds:[p.openings[0].id],thresholds:{...thresholds,maxTravelDistance:100}}),r=checkSpatialRequirements(p,{spatial:s});assert.deepEqual(r.diagnostics,[]);assert.equal(r.stairs.length,1);const stair=r.stairs[0];assert.equal(stair.kind,'straight');near(stair.length,3.6+(stair.riserCount-1)*.28);assert.equal(r.summary.reachable,3);assert.equal(r.routes.find(x=>x.spaceId==='UPPER-ROOM').reachable,true);
    // The diagonal selected start in the adjoining small room has a conservative
    // path cross-section below 1.2 m. That separate negative result is retained.
    assert.equal(r.status,'failed');assert.ok(r.results.filter(x=>x.status==='fail').every(x=>x.requirementId==='CORRIDOR-WIDTH'));assert.ok(r.results.filter(x=>['STAIR-WIDTH','STAIR-HEADROOM','RISER-HEIGHT','TREAD-DEPTH'].includes(x.requirementId)).every(x=>x.status==='pass'));
  }
});

test('straight-line stair shortcuts, missing upper doors and unrepresented rooms cannot create passing results',()=>{
  const p=createIntegratedBimProject(),original=p.bim.engineering.spatial;
  const shortcut=structuredClone(original),edge=shortcut.edges.find(e=>e.kind==='stair');edge.path=[edge.path[0],edge.path.at(-1)];let r=checkSpatialRequirements(p,{spatial:shortcut});assert.equal(r.status,'failed');assert.ok(r.diagnostics.some(d=>d.code==='invalid-stair-route'));assert.ok(r.routes.some(v=>v.levelId==='L02'&&!v.reachable));
  const missingDoor=structuredClone(original);missingDoor.edges=missingDoor.edges.filter(e=>e.doorId!=='CORE-L02-DOOR');r=checkSpatialRequirements(p,{spatial:missingDoor});assert.equal(r.status,'failed');assert.equal(r.summary.stairs,0);assert.ok(r.diagnostics.some(d=>d.code==='invalid-stair-route'));
  const omitted=structuredClone(original);for(const n of omitted.nodes.filter(n=>n.kind==='start'))n.kind='junction';r=checkSpatialRequirements(p,{spatial:omitted});assert.equal(r.status,'failed');assert.ok(r.diagnostics.some(d=>d.code==='missing-room-start'));
});

test('upper-storey exterior doors do not count as ground exits',()=>{
  const p=createIntegratedBimProject(),s=buildSpatialRoutes(p,{exitDoorIds:['A2-D0'],thresholds:{...thresholds,maxTravelDistance:100}}),r=checkSpatialRequirements(p,{spatial:s});assert.equal(r.status,'failed');assert.equal(r.summary.reachable,0);assert.ok(r.diagnostics.some(d=>d.code==='invalid-exit-connection'));
});

test('actual full and off-centre slab caps invalidate stair paths instead of allowing a false hole',()=>{
  for(const partial of [false,true]){
    let p=createIntegratedBimProject();const before=p.bim.engineering.spatial,opening=deriveStairGeometry(p).openings[0],host=p.bim.authoring.slabs.find(s=>s.id===opening.slabId),width=partial?.2:opening.width;
    p.bim.authoring.slabs.push({...structuredClone(host),id:'BLOCKED-CORE',name:'实际封堵楼板',profile:[[opening.x,opening.y],[opening.x+width,opening.y],[opening.x+width,opening.y+opening.depth],[opening.x,opening.y+opening.depth]],holes:[],nodeIds:[],holeNodeIds:[],z:opening.z,attachment:'fixed',thickness:opening.thickness,typeId:null,replacesDerivedId:null});p=normalizeBuildingProject(p);
    assert.equal(checkSpatialRequirements(p,{spatial:before}).status,'stale');const r=calculate(p);assert.equal(r.status,'failed');assert.ok(r.diagnostics.some(d=>d.code==='invalid-stair-route'&&/楼板|全净宽/.test(d.message)));assert.ok(r.routes.some(r=>r.levelId==='L02'&&!r.reachable));
  }
});

test('referenced stair geometry changes stale existing routes even when stable stair IDs survive',()=>{
  let p=createIntegratedBimProject();const original=p.bim.engineering.spatial;p.openings.find(o=>o.id==='CORE-L02-DOOR').offset+=.1;p=normalizeBuildingProject(p);assert.equal(deriveStairGeometry(p).stairs.length,2);const r=checkSpatialRequirements(p,{spatial:original});assert.equal(r.status,'stale');assert.equal(r.routes.length,0);
});
