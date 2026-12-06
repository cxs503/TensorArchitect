import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createBuildingProject, normalizeBuildingProject, validateBuildingProject,
  analyzeBuildingProject, generateBuildingLayout, generateBuildingAlternatives,
  applyBuildingAlternative, applyBuildingCommands, buildingProjectKey,
  saveBuildingVersion, restoreBuildingVersion, wallBounds, wallLength, openingSegment,reconfigureBuildingLayout,
} from '../dist/core/building-project.js';

const clone=v=>structuredClone(v);
const approx=(a,b,tolerance=1e-6)=>assert.ok(Math.abs(a-b)<=tolerance,`${a} != ${b}`);
const failed=(project,code)=>analyzeBuildingProject(project).checks.filter(c=>c.status==='fail'&&(!code||c.code===code));

test('two-storey fixture has independently calculable net area, envelope area and actual access',()=>{
  const p=createBuildingProject(),a=analyzeBuildingProject(p),floorArea=28*18;
  const innerArea=(28-2*.3)*(18-2*.3);
  const corridorWalls=2*(28-2*.3)*.2;
  const sixPartitions=6*.2*((18-2*.3-2*.2-2.4)/2);
  approx(a.summary.siteArea,60*44);approx(a.summary.grossFloorArea,2*floorArea);
  approx(a.summary.netSpaceArea,2*(innerArea-corridorWalls-sixPartitions));
  approx(a.summary.floorAreaRatio,1008/2640);approx(a.summary.coverage,504/2640);
  assert.equal(a.summary.spaceCount,18);assert.equal(a.summary.doorCount,18);assert.equal(a.summary.windowCount,10);
  assert.equal(a.spaces.every(s=>s.connected),true);assert.deepEqual(failed(p),[]);
  assert.equal(a.summary.engineeringApproved,false);assert.ok(a.issues.some(i=>i.code==='fire-review'&&i.status==='pending'));
  assert.ok(a.issues.some(i=>i.code==='structure'&&i.status==='pending'));
  assert.equal(p.provenance.kind,'validation-example');
});

test('external wall extents cover all four building corners without fictional missing patches',()=>{
  const p=createBuildingProject(),walls=p.walls.filter(w=>w.levelId==='L01'&&w.kind==='external').map(wallBounds);
  for(const [x,y] of [[.01,.01],[27.99,.01],[.01,17.99],[27.99,17.99]])assert.ok(walls.some(w=>x>w.x&&x<w.x+w.width&&y>w.y&&y<w.y+w.depth));
  approx(walls.reduce((sum,w)=>sum+w.width*w.depth,0),28*18-27.4*17.4);
});

test('three parameter strategies produce different real room coordinates and preserve project controls',()=>{
  const p=createBuildingProject(),before=clone(p),alternatives=generateBuildingAlternatives(p);
  assert.equal(alternatives.length,3);assert.ok(alternatives.every(a=>a.applicable));
  assert.equal(new Set(alternatives.map(a=>JSON.stringify(a.project.spaces))).size,3);
  for(const a of alternatives){assert.equal(a.source,'deterministic-layout');assert.equal(a.baseKey,buildingProjectKey(p));assert.deepEqual(a.project.constraints,p.constraints);assert.deepEqual(a.project.program,p.program);assert.deepEqual(a.project.site,p.site);assert.deepEqual(a.project.levels,p.levels);assert.equal(a.analysis.summary.geometryValid,true);assert.equal(a.analysis.spaces.every(s=>s.connected),true);}
  assert.deepEqual(p,before);
});

test('model parameters actually influence geometry and taskbook weighting',()=>{
  const p=createBuildingProject(),order=p.program.map(v=>v.id);
  const a=generateBuildingLayout(p,{strategy:'horizontal',corridorWidth:2.4,programOrder:order,roomWeights:{'P-OFFICE':.8}});
  const b=generateBuildingLayout(p,{strategy:'horizontal',corridorWidth:3.2,programOrder:order,roomWeights:{'P-OFFICE':1.4}});
  const officeId=a.spaces.find(s=>s.programId==='P-OFFICE').id;
  const oa=a.spaces.find(s=>s.id===officeId),ob=b.spaces.find(s=>s.id===officeId);assert.notEqual(oa.width*oa.depth,ob.width*ob.depth);
  assert.equal(b.spaces.find(s=>s.id==='L01-CIRC').depth,3.2);
  assert.deepEqual(b.program,p.program);assert.deepEqual(b.constraints,p.constraints);
  assert.throws(()=>generateBuildingLayout(p,{strategy:'horizontal',corridorWidth:.5}),/范围/);
  assert.throws(()=>generateBuildingLayout(p,{roomWeights:{'P-OFFICE':10}}),/范围/);
  assert.throws(()=>generateBuildingLayout(p,{programOrder:['P-OFFICE']}),/恰好/);
  assert.throws(()=>generateBuildingLayout(p,{roomWeights:{unknown:1}}),/未知/);
});

test('room count is derived from program and reordered programs keep instance identity and level assignment',()=>{
  const p=createBuildingProject();p.program[0].count=5;p.program[1].count=3;
  const a=generateBuildingLayout(p,{strategy:'horizontal'}),b=generateBuildingLayout(p,{strategy:'horizontal',programOrder:p.program.map(v=>v.id).reverse()});
  for(const q of p.program)assert.equal(a.spaces.filter(s=>s.programId===q.id).length,q.count);
  const identity=p=>p.spaces.filter(s=>s.programId).map(({id,levelId,programId})=>({id,levelId,programId})).sort((a,b)=>a.id.localeCompare(b.id));
  assert.deepEqual(identity(a),identity(b));assert.equal(analyzeBuildingProject(a).summary.geometryValid,true);
  for(const level of a.levels){const cores=a.spaces.filter(s=>s.levelId===level.id&&s.kind==='stair');assert.equal(cores.length,2);}
});

test('numeric strings, non-finite values, missing hosts, duplicate IDs and out-of-bounds geometry are rejected',()=>{
  const changes=[
    p=>{p.site.width='60';},p=>{p.spaces[0].width=NaN;},p=>{p.levels[0].height=Infinity;},
    p=>{p.spaces[0].id=p.spaces[1].id;},p=>{p.openings[0].wallId='MISSING';},
    p=>{p.spaces[0].x=27;},p=>{p.buildings[0].x=59;},p=>{p.walls[0].height=3.6;},
    p=>{p.openings[0].offset=100;},p=>{p.openings.find(o=>o.kind==='door').sill=.2;},
    p=>{p.walls[0].x2=p.walls[0].x1;p.walls[0].y2=p.walls[0].y1;},
    p=>{p.provenance.engineeringApproved=true;},
  ];
  for(const change of changes){const p=createBuildingProject();change(p);assert.throws(()=>normalizeBuildingProject(p));}
  const clean=createBuildingProject();assert.deepEqual(validateBuildingProject(clean),clean);
});

test('design conflicts remain visible rather than silently moving rooms or opening geometry',()=>{
  const p=createBuildingProject(),a=p.spaces.find(s=>s.programId==='P-OFFICE'),b=p.spaces.find(s=>s.programId==='P-MEETING'&&s.levelId===a.levelId);
  b.x=a.x;b.y=a.y;b.width=a.width;b.depth=a.depth;const before=clone(p);
  assert.ok(failed(p,'space-overlap').length);assert.deepEqual(p,before);
  const doors=createBuildingProject(),d=clone(doors.openings.find(o=>o.kind==='door'));d.id='DUPLICATE-GEOMETRY';doors.openings.push(d);
  assert.ok(failed(doors,'opening-overlap').length);
  const walls=createBuildingProject(),w=clone(walls.walls[0]);w.id='DUPLICATE-WALL';walls.walls.push(w);
  assert.ok(failed(walls,'wall-overlap').length);
});

test('door graph loses access when a real room door is removed, without implying fire approval',()=>{
  const p=createBuildingProject(),space=p.spaces.find(s=>s.programId==='P-OFFICE'&&s.levelId==='L01');
  const door=p.openings.find(o=>o.kind==='door'&&o.id.endsWith(space.id.replace('L01-','')));assert.ok(door);
  p.openings=p.openings.filter(o=>o.id!==door.id);const a=analyzeBuildingProject(p);
  assert.equal(a.spaces.find(s=>s.id===space.id).connected,false);assert.ok(failed(p,'space-access').some(v=>v.objectIds.includes(space.id)));
  assert.equal(a.summary.engineeringApproved,false);
});

test('missing room enclosure is reported after a wall is removed',()=>{
  const p=createBuildingProject(),wall=p.walls.find(w=>w.levelId==='L01'&&w.kind==='external'&&w.id.endsWith('-S'));
  p.walls=p.walls.filter(w=>w.id!==wall.id);p.openings=p.openings.filter(o=>o.wallId!==wall.id);
  assert.ok(failed(p,'space-enclosure').length);assert.equal(analyzeBuildingProject(p).summary.geometryValid,false);
});

test('changed taskbook use and enlarged envelope are explicit unresolved design conflicts',()=>{
  const p=createBuildingProject();p.program[0].kind='residential';const a=analyzeBuildingProject(p);assert.ok(a.checks.some(c=>c.code==='program-kind'&&c.status==='fail'));assert.equal(a.program[0].actualCount,0);
  const envelope=createBuildingProject();envelope.buildings[0].width+=2;assert.ok(failed(envelope,'building-enclosure').length);
});

test('upper-storey connectivity is independent of JSON array order and requires an aligned stair',()=>{
  const p=createBuildingProject(),before=analyzeBuildingProject(p);p.levels.reverse();
  assert.deepEqual(analyzeBuildingProject(p).spaces.map(s=>[s.id,s.connected]),before.spaces.map(s=>[s.id,s.connected]));
  const stair=p.spaces.find(s=>s.levelId==='L02'&&s.kind==='stair');stair.x+=.1;
  assert.ok(failed(p,'core-alignment').length);
  const overlap=createBuildingProject();overlap.levels[1].elevation=3.4;assert.ok(failed(overlap,'level-overlap').length);
});

test('user requirements fail openly when changed and are not relaxed by a layout',()=>{
  const p=createBuildingProject();p.constraints.maxHeight=6;p.constraints.maxFloorAreaRatio=.3;p.constraints.maxCoverage=.15;p.constraints.minCorridorWidth=3;
  p.program[0].minArea=57;p.program[0].targetArea=100;
  const generated=generateBuildingLayout(p,{strategy:'horizontal'}),a=analyzeBuildingProject(generated);
  assert.deepEqual(generated.constraints,p.constraints);assert.deepEqual(generated.program,p.program);
  for(const code of ['height','floor-area-ratio','coverage','corridor-width'])assert.ok(a.checks.some(c=>c.code===code&&c.status==='fail'));
  assert.ok(a.checks.some(c=>c.code==='program-target'&&c.status==='warning'));assert.equal(a.summary.readyForCoordination,false);
  const tooMany=createBuildingProject();tooMany.program[0].count=150;assert.throws(()=>generateBuildingLayout(tooMany),/无法|不足/);
});

test('lock preservation covers unchanged plans, moved geometry, locked parents and hosted openings',()=>{
  const p=createBuildingProject();p.spaces.find(s=>s.id==='L01-STAIR-A').locked=true;
  const same=generateBuildingLayout(p,{strategy:'horizontal'});assert.deepEqual(same.spaces.find(s=>s.id==='L01-STAIR-A'),p.spaces.find(s=>s.id==='L01-STAIR-A'));
  assert.throws(()=>generateBuildingLayout(p,{strategy:'vertical'}),/锁定/);
  assert.throws(()=>applyBuildingCommands(p,[{op:'update',collection:'buildings',id:'B01',changes:{x:13}}]),/锁定/);
  const wall=createBuildingProject();wall.walls.find(w=>w.id==='L01-W-S').locked=true;const win=wall.openings.find(o=>o.wallId==='L01-W-S');
  assert.throws(()=>applyBuildingCommands(wall,[{op:'update',collection:'openings',id:win.id,changes:{width:win.width-.1}}]),/锁定/);
  const extra={...win,id:'NEW-HOSTED-WINDOW',offset:.1,width:.3};assert.throws(()=>applyBuildingCommands(wall,[{op:'add',collection:'openings',id:extra.id,value:extra}]),/锁定/);
  const candidate={baseKey:buildingProjectKey(wall),source:'model-generated',project:clone(wall)};candidate.project.openings.push(extra);assert.throws(()=>applyBuildingAlternative(wall,candidate),/锁定/);
  const floor=createBuildingProject();floor.levels[0].locked=true;const newOpening={...floor.openings.find(o=>o.kind==='window'),id:'NEW-ON-LOCKED-LEVEL',offset:.1,width:.3};assert.throws(()=>applyBuildingCommands(floor,[{op:'add',collection:'openings',id:newOpening.id,value:newOpening}]),/锁定/);
  const opening=createBuildingProject(),locked=opening.openings.find(o=>o.kind==='window');locked.locked=true;
  assert.throws(()=>applyBuildingCommands(opening,[{op:'update',collection:'levels',id:'L01',changes:{height:3.7}}]),/锁定/);
});

test('explicit envelope and level reconfiguration regenerates dependent objects in one transaction',()=>{
  const p=createBuildingProject(),before=clone(p);
  assert.throws(()=>applyBuildingCommands(p,[{op:'update',collection:'buildings',id:'B01',changes:{width:25}}]),/边界/);
  const updated=reconfigureBuildingLayout(p,{buildingUpdates:[{id:'B01',changes:{width:25,depth:17}}],levelUpdates:[{id:'L01',changes:{height:3.2}},{id:'L02',changes:{elevation:3.2,height:3.2}}],parameters:{strategy:'horizontal',corridorWidth:2.4},expectedKey:buildingProjectKey(p)});
  assert.equal(updated.buildings[0].width,25);assert.equal(updated.levels[1].elevation,3.2);assert.ok(updated.walls.every(w=>Math.abs(w.height-2.95)<1e-9));assert.equal(updated.revision,p.revision+1);assert.equal(analyzeBuildingProject(updated).summary.geometryValid,true);assert.deepEqual(updated.constraints,p.constraints);assert.deepEqual(p,before);
  const locked=clone(p);locked.spaces[0].locked=true;assert.throws(()=>reconfigureBuildingLayout(locked,{buildingUpdates:[{id:'B01',changes:{width:25}}]}),/锁定/);
  assert.throws(()=>reconfigureBuildingLayout(p,{levelUpdates:[{id:'L01',changes:{buildingId:'B02'}}]}),/未知/);
  assert.throws(()=>reconfigureBuildingLayout(p,{buildingUpdates:[{id:'B01',changes:{locked:false}}]}),/未知/);
  assert.throws(()=>reconfigureBuildingLayout(p,{buildingUpdates:[{id:'B01',changes:{width:5}}]}),/不足|无法/);
  assert.throws(()=>reconfigureBuildingLayout(p,{expectedKey:'stale'}),/过期/);
  assert.deepEqual(p,before);
});

test('alternatives require the current design key and preserve subsequently recorded model evidence',()=>{
  const p=createBuildingProject(),a=generateBuildingAlternatives(p)[1];a.source='model-generated';
  p.designRuns.push({id:'actual-run',source:'provider',createdAt:'2026-12-06T01:00:00Z',usage:{totalTokens:123}});
  p.issues.push({id:'I01',title:'核对墙体做法',discipline:'architecture',status:'open',note:'待项目确认',objectIds:[]});
  const adopted=applyBuildingAlternative(p,a);assert.deepEqual(adopted.designRuns,p.designRuns);assert.deepEqual(adopted.issues,p.issues);assert.equal(adopted.revision,p.revision+1);
  const stale=clone(p);stale.brief.intent+=' 新任务';assert.throws(()=>applyBuildingAlternative(stale,a),/起点/);
  const malicious=clone(a);malicious.project.constraints.maxHeight=100;assert.throws(()=>applyBuildingAlternative(p,malicious),/控制输入/);
  const bad=clone(a);for(const key of ['x','y','width','depth'])bad.project.spaces[1][key]=bad.project.spaces[2][key];assert.throws(()=>applyBuildingAlternative(p,bad),/几何|边界/);
});

test('atomic commands do not partially mutate input and unlocking is an explicit operator action',()=>{
  const p=createBuildingProject(),before=clone(p),target=p.spaces[0];
  assert.throws(()=>applyBuildingCommands(p,[{op:'update',collection:'spaces',id:target.id,changes:{name:'新名称'}},{op:'remove',collection:'levels',id:target.levelId}]),/不存在/);assert.deepEqual(p,before);
  const changed=applyBuildingCommands(p,[{op:'update',collection:'spaces',id:target.id,changes:{name:'有名字的空间'}}],{expectedKey:buildingProjectKey(p)});assert.equal(changed.revision,p.revision+1);assert.equal(changed.spaces[0].name,'有名字的空间');assert.deepEqual(p,before);
  assert.throws(()=>applyBuildingCommands(p,[],{expectedKey:'old'}),/过期/);
  p.spaces[0].locked=true;assert.throws(()=>applyBuildingCommands(p,[{op:'update',collection:'spaces',id:p.spaces[0].id,changes:{locked:false}}]),/操作者/);
  const unlocked=applyBuildingCommands(p,[{op:'update',collection:'spaces',id:p.spaces[0].id,changes:{locked:false,name:'手动解锁'}}],{allowUnlock:true});assert.equal(unlocked.spaces[0].locked,false);
});

test('version roundtrip preserves a bounded snapshot and restores geometry without inventing review approval',()=>{
  const p=createBuildingProject(),saved=saveBuildingVersion(p,'第一轮');assert.equal(saved.versions.length,1);assert.deepEqual(saved.versions[0].snapshot.versions,[]);assert.deepEqual(saved.versions[0].snapshot.designRuns,[]);
  const modified=generateBuildingLayout(saved,{strategy:'vertical'});modified.designRuns=[{id:'record-1',status:'complete'}];modified.provenance.geometryReviewed=true;
  const restored=restoreBuildingVersion(modified,modified.versions[0].id);assert.deepEqual(restored.spaces,p.spaces);assert.equal(restored.revision,modified.revision+1);assert.equal(restored.provenance.geometryReviewed,false);assert.deepEqual(restored.designRuns,modified.designRuns);
  assert.deepEqual(normalizeBuildingProject(JSON.parse(JSON.stringify(restored))),restored);
  const nested=clone(saved);nested.versions[0].snapshot.versions=[clone(saved.versions[0])];assert.throws(()=>normalizeBuildingProject(nested),/嵌套/);
});

test('records reject secret fields, non-finite values and malformed snapshot references',()=>{
  const p=createBuildingProject();p.designRuns=[{id:'run',apiKey:'should-not-be-stored'}];assert.throws(()=>normalizeBuildingProject(p),/凭据/);
  p.designRuns=[{id:'run',metrics:{x:NaN}}];assert.throws(()=>normalizeBuildingProject(p),/有限/);
  p.designRuns=[{id:'run',usage:{inputTokens:123,outputTokens:456},parameters:{strategy:'horizontal'}}];assert.equal(normalizeBuildingProject(p).designRuns[0].usage.outputTokens,456);
});

test('opening segment uses wall start and direction, including reversed wall axes',()=>{
  const w={x1:10,y1:8,x2:2,y2:8,thickness:.2},o={offset:1,width:2};
  approx(wallLength(w),8);assert.deepEqual(openingSegment(w,o),{x1:9,y1:8,x2:7,y2:8});
  assert.deepEqual(wallBounds(w),{x:2,y:7.9,width:8,depth:.2});
});
