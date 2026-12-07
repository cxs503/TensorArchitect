import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAgentScene,analyzeAgentScene,agentSceneMesh,exportAgentSceneSVG,exportAgentSceneOBJ} from '../dist/core/agent-scene.js';
import {listAgentTools,getAgentTool,executeAgentTool} from '../dist/core/agent-tool-catalog.js';

const object=(id,kind,geometry)=>({id,name:id,kind,geometry,material:{color:'#39a76b'}});
const polygon=(id,points,kind='green',holes=[])=>object(id,kind,{type:'polygon',points,holes,z:0,height:0});
const path=(id,points,width=2,extra={})=>object(id,'walkway',{type:'path',points,width,...extra});
const scene=(objects=[],boundary=[[0,0],[100,0],[100,80],[0,80]])=>({format:'tensorarchitect-agent-scene',version:1,name:'独立几何验收',units:'m',site:{boundary},objects,assumptions:['概念场地，非测绘数据。']});
const check=(result,id)=>result.checks.find(item=>item.id===id);
const approx=(actual,expected,tolerance=1e-5)=>assert.ok(Math.abs(actual-expected)<=tolerance,`${actual} != ${expected}`);

test('free semantic kinds share one canonical scene and normalization cannot accept forged approval',()=>{
  const raw=scene([object('A','wetland-habitat',{type:'box',x:4,y:5,z:0,width:8,depth:6,height:2,rotation:30})]);
  const normalized=normalizeAgentScene(raw);
  assert.equal(normalized.objects[0].kind,'wetland-habitat');
  assert.deepEqual(normalizeAgentScene(normalized),normalized);
  assert.equal(raw.site.color,undefined);
  assert.throws(()=>normalizeAgentScene({...raw,engineeringApproved:true}),/未知字段/);
  assert.throws(()=>normalizeAgentScene({...raw,units:'mm'}),/米制/);
  const duplicate=scene([raw.objects[0],structuredClone(raw.objects[0])]);assert.throws(()=>normalizeAgentScene(duplicate),/重复/);
  assert.throws(()=>normalizeAgentScene(scene([object('site','thing',{type:'sphere',x:1,y:1,z:1,radius:1})])),/保留值/);
});

test('invalid topology, dimensions and nonfinite output are rejected before downstream display or checks',()=>{
  assert.throws(()=>normalizeAgentScene(scene([polygon('bow',[[1,1],[9,9],[1,9],[9,1]])])),/相交/);
  assert.throws(()=>normalizeAgentScene(scene([polygon('hole',[[1,1],[9,1],[9,9],[1,9]],'green',[[[8,8],[12,8],[12,12],[8,12]]])])),/孔洞/);
  assert.throws(()=>normalizeAgentScene(scene([path('zero',[[2,2],[2,2]])])),/零长度/);
  assert.throws(()=>normalizeAgentScene(scene([path('negative',[[2,2],[8,2]],-2)])),/宽度/);
  assert.throws(()=>normalizeAgentScene(scene([object('infinite','thing',{type:'sphere',x:Infinity,y:10,z:2,radius:1})])),/有限数/);
});

test('concave boundary containment checks complete edges and path width, not only vertices or centreline',()=>{
  const boundary=[[0,0],[10,0],[10,10],[7,10],[7,3],[3,3],[3,10],[0,10]];
  const result=analyzeAgentScene(scene([
    polygon('bridge-over-notch',[[1,6],[9,6],[9,8],[1,8]]),
    path('too-wide',[[.5,1],[.5,9]],2),
    path('valid',[[1.1,1],[8.9,1]],1.8),
  ],boundary));
  assert.deepEqual(result.objects.filter(o=>!o.withinSite).map(o=>o.id),['bridge-over-notch','too-wide']);
  assert.equal(check(result,'site-containment').status,'fail');
});

test('circular radius and rotated box corners participate in actual containment',()=>{
  const result=analyzeAgentScene(scene([
    object('tree-edge','tree',{type:'sphere',x:1,y:20,z:4,radius:3}),
    object('rotated','pavilion',{type:'box',x:1,y:10,z:0,width:8,depth:8,height:4,rotation:45}),
    object('circle-in','pond',{type:'cylinder',x:10,y:40,z:0,radius:2,height:.2}),
  ]));
  assert.equal(result.objects[0].withinSite,false);assert.equal(result.objects[1].withinSite,false);assert.equal(result.objects[2].withinSite,true);
  approx(result.objects[2].footprintAreaM2,Math.PI*4);
});

test('area uses polygon holes and only reports actual coverage for disjoint in-bound projections',()=>{
  const raw=scene([
    polygon('lawn-a',[[10,10],[30,10],[30,30],[10,30]],'green',[[[15,15],[15,25],[25,25],[25,15]]]),
    polygon('lawn-b',[[40,10],[60,10],[60,30],[40,30]]),
  ]);
  const result=analyzeAgentScene(raw,{criteria:[{id:'area',type:'area',kind:'green',min:700,max:700},{id:'ratio',type:'area-ratio',kind:'green',min:.0875,max:.0875}]});
  approx(result.metrics.siteAreaM2,8000);approx(result.metrics.footprintSumM2ByKind.green,700);
  assert.equal(check(result,'area').status,'pass');assert.equal(check(result,'ratio').status,'pass');
  assert.equal(result.engineeringApproved,false);assert.equal(check(result,'design-acceptance').status,'unknown');
});

test('duplicate and collinear partial overlaps cannot manufacture a passing green coverage result',()=>{
  const duplicate=scene([polygon('a',[[1,1],[11,1],[11,5],[1,5]]),polygon('b',[[1,1],[11,1],[11,5],[1,5]])]);
  const partial=scene([polygon('a',[[1,1],[51,1],[51,5],[1,5]]),polygon('b',[[50,1],[99,1],[99,5],[50,5]])]);
  for(const input of [duplicate,partial]){
    const result=analyzeAgentScene(input,{criteria:[{id:'ratio',type:'area-ratio',kind:'green',min:.01}]});
    assert.equal(check(result,'ratio').status,'unknown');assert.match(check(result,'ratio').message,/重叠/);
  }
  const adjacent=scene([polygon('a',[[1,1],[11,1],[11,5],[1,5]]),polygon('b',[[11,1],[21,1],[21,5],[11,5]])]);
  assert.equal(check(analyzeAgentScene(adjacent,{criteria:[{id:'area',type:'area',kind:'green',min:80,max:80}]}),'area').status,'pass');
});

test('an object entirely in a polygon hole does not produce a false overlap',()=>{
  const input=scene([
    polygon('frame',[[10,10],[30,10],[30,30],[10,30]],'green',[[[14,14],[14,26],[26,26],[26,14]]]),
    polygon('island',[[16,16],[24,16],[24,24],[16,24]]),
  ]);
  const result=analyzeAgentScene(input,{criteria:[{id:'area',type:'area',kind:'green',min:320,max:320}]});
  assert.equal(check(result,'area').status,'pass');
});

test('path connectivity uses intersections and width but respects distinct walking elevations',()=>{
  const a=path('east-west',[[10,20],[40,20]]),b=path('north-south',[[25,10],[25,30]]),c=path('remote',[[70,60],[90,60]]);
  const requirements={criteria:[{id:'network',type:'path-connected',kind:'walkway'},{id:'width',type:'path-width',kind:'walkway',min:2}]};
  const connected=analyzeAgentScene(scene([a,b]),requirements);assert.equal(check(connected,'network').status,'pass');approx(connected.metrics.pathLengthM,50);assert.equal(check(connected,'width').status,'pass');
  const disconnected=analyzeAgentScene(scene([a,b,c]),requirements);assert.equal(check(disconnected,'network').status,'fail');assert.equal(check(disconnected,'network').evidence.componentCount,2);
  const elevated=structuredClone(b);elevated.geometry.z=5;
  assert.equal(check(analyzeAgentScene(scene([a,elevated]),requirements),'network').status,'fail');
  const near=path('buffer-contact',[[41.5,20],[50,20]]);assert.equal(check(analyzeAgentScene(scene([a,near]),requirements),'network').status,'pass');
});

test('path surface estimates are never misreported as union coverage or measured object area',()=>{
  const result=analyzeAgentScene(scene([path('loop',[[10,10],[40,10],[40,30],[10,30]],2,{closed:true})]),{criteria:[{id:'path-area',type:'area-ratio',kind:'walkway',min:.01}]});
  approx(result.metrics.pathLengthM,100);assert.equal(result.objects[0].footprintAreaM2,null);approx(result.objects[0].pathSurfaceEstimateM2,200);
  assert.equal(check(result,'path-area').status,'unknown');assert.deepEqual(result.metrics.footprintUnmeasuredObjectIds,['loop']);
});

test('unknown and malformed criteria remain unknown, with no inferred semantic approval',()=>{
  const result=analyzeAgentScene(scene([polygon('pond',[[10,10],[20,10],[20,20],[10,20]],'pond')]),{criteria:[{id:'aesthetic',type:'beautiful',min:10},{id:'malformed',type:'object-count',min:-3}],manualChecks:['当地防洪条件']});
  assert.equal(check(result,'aesthetic').status,'unknown');assert.equal(check(result,'malformed').status,'unknown');assert.equal(check(result,'manual-1').status,'unknown');
  assert.equal(result.engineeringApproved,false);
});

test('concave and holed geometry triangulates with exact plan area, shared OBJ topology and escaped SVG labels',()=>{
  const input=scene([
    polygon('concave',[[10,10],[30,10],[30,20],[20,20],[20,30],[10,30]]),
    polygon('holed',[[40,10],[60,10],[60,30],[40,30]],'green',[[[45,15],[45,25],[55,25],[55,15]]]),
  ]);
  input.name='<script>unsafe</script>';input.objects[0].name='A & B <name>';
  const mesh=agentSceneMesh(input);
  for(const f of mesh.faces){assert.equal(f.indices.length,3);for(const i of f.indices)assert.ok(Number.isInteger(i)&&i>=0&&i<mesh.vertices.length);}
  for(const objectId of ['concave','holed']){
    const total=mesh.faces.filter(f=>f.objectId===objectId).reduce((sum,f)=>{const [a,b,c]=f.indices.map(i=>mesh.vertices[i]);return sum+Math.abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))/2;},0);
    approx(total,300);
  }
  assert.ok(mesh.objects.some(o=>o.id==='site'));
  const obj=exportAgentSceneOBJ(input);assert.equal(obj.split('\n').filter(l=>l.startsWith('v ')).length,mesh.vertices.length);assert.equal(obj.split('\n').filter(l=>l.startsWith('f ')).length,mesh.faces.length);
  const svg=exportAgentSceneSVG(input);assert.ok(!svg.includes('<script>'));assert.match(svg,/&lt;script&gt;/);assert.match(svg,/fill-rule="evenodd"/);assert.match(svg,/A &amp; B &lt;name&gt;/);
});

test('all primitive surfaces use finite actual coordinates and preserve object lineage',()=>{
  const input=scene([
    object('box','shelter',{type:'box',x:8,y:8,z:0,width:4,depth:5,height:3,rotation:17}),
    object('trunk','tree-trunk',{type:'cylinder',x:25,y:25,z:0,radius:.3,height:3}),
    object('canopy','tree-canopy',{type:'sphere',x:25,y:25,z:4,radius:2}),
    path('walk',[[30,10],[40,20],[50,10]],2),
  ]);
  const mesh=agentSceneMesh(input);assert.equal(mesh.objects.length,5);assert.ok(mesh.vertices.every(p=>p.length===3&&p.every(Number.isFinite)));
  for(const object of mesh.objects){assert.ok(object.faceCount>0);assert.ok(mesh.faces.slice(object.firstFace,object.firstFace+object.faceCount).every(f=>f.objectId===object.id));}
  approx(mesh.bounds.max[2],6);
});

test('solid meshes have outward winding and independently computed positive enclosed volumes',()=>{
  const input=scene([
    object('box','solid',{type:'box',x:8,y:8,z:2,width:4,depth:5,height:3,rotation:17}),
    object('cylinder','solid',{type:'cylinder',x:25,y:25,z:0,radius:2,height:3}),
    object('sphere','solid',{type:'sphere',x:40,y:40,z:4,radius:2}),
    object('courtyard','solid',{type:'polygon',points:[[50,10],[70,10],[70,30],[50,30]],holes:[[[55,15],[55,25],[65,25],[65,15]]],z:2,height:3}),
  ]);
  const mesh=agentSceneMesh(input),volume=id=>mesh.faces.filter(f=>f.objectId===id).reduce((sum,f)=>{const[a,b,c]=f.indices.map(i=>mesh.vertices[i]);return sum+(a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]))/6;},0);
  approx(volume('box'),60,1e-4);approx(volume('courtyard'),900,1e-4);
  assert.ok(Math.abs(volume('cylinder')/(Math.PI*4*3)-1)<.007);
  assert.ok(Math.abs(volume('sphere')/(4*Math.PI*8/3)-1)<.065);
});

test('rounded path caps and bends form one surface without duplicate coplanar coverage',()=>{
  const diskArea=16*Math.sin(2*Math.PI/32);
  for(const [points,closed,expected] of [
    [[[10,10],[20,10]],false,20+diskArea],
    [[[10,10],[20,10],[20,20]],false,39+1.25*diskArea],
    [[[10,10],[20,10],[20,18],[10,18]],true,68+diskArea],
  ]){
    const mesh=agentSceneMesh(scene([path('stroke',points,2,{closed,height:.2})]));
    const faces=mesh.faces.filter(f=>f.objectId==='stroke');
    const surface=faces.filter(f=>f.indices.every(i=>mesh.vertices[i][2]===.2));
    const measured=surface.reduce((sum,f)=>{const [a,b,c]=f.indices.map(i=>mesh.vertices[i]);return sum+Math.abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))/2;},0);
    approx(measured,expected,1e-4);
    const edgeCounts=new Map();
    for(const face of faces)for(let i=0;i<3;i++){const edge=[face.indices[i],face.indices[(i+1)%3]].sort((a,b)=>a-b).join(':');edgeCounts.set(edge,(edgeCounts.get(edge)??0)+1);}
    assert.ok([...edgeCounts.values()].every(count=>count===2),'every solid edge must have two incident faces');
  }
});

test('self-crossing and concave paths triangulate closed merged surfaces with consistent enclosed volume',()=>{
  for(const points of [
    [[10,10],[30,30],[10,30],[30,10]],
    [[10,10],[30,10],[30,15],[15,15],[15,30],[10,30],[10,10]],
    [[10,10],[20,10],[10,10]],
  ]){
    const mesh=agentSceneMesh(scene([path('stroke',points,2,{height:.2})]));
    const faces=mesh.faces.filter(f=>f.objectId==='stroke'),edges=new Map();let area=0,volume=0;
    for(const f of faces){const[a,b,c]=f.indices.map(i=>mesh.vertices[i]);if(a[2]===.2&&b[2]===.2&&c[2]===.2)area+=Math.abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))/2;volume+=(a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]))/6;for(let i=0;i<3;i++){const key=[f.indices[i],f.indices[(i+1)%3]].sort((a,b)=>a-b).join(':');edges.set(key,(edges.get(key)??0)+1);}}
    assert.ok([...edges.values()].every(count=>count===2));approx(volume,area*.2,1e-5);assert.ok(area>0);
  }
});

test('free semantic category names cannot alter prototypes or corrupt metric accumulation',()=>{
  const result=analyzeAgentScene(scene([
    polygon('a',[[1,1],[5,1],[5,5],[1,5]],'__proto__'),
    polygon('b',[[10,1],[14,1],[14,5],[10,5]],'constructor'),
  ]));
  assert.equal(result.metrics.kindCounts.__proto__,1);assert.equal(result.metrics.kindCounts.constructor,1);
  assert.equal(result.metrics.footprintSumM2ByKind.__proto__,16);assert.equal(result.metrics.footprintSumM2,32);
});

test('tool registry exposes reusable capabilities without silently substituting a courtyard task',async()=>{
  const tools=listAgentTools();assert.ok(tools.length>=10);assert.ok(tools.every(t=>t.id&&t.version&&t.verification.scope&&t.source));
  assert.equal(getAgentTool('park-template'),null);assert.ok(listAgentTools('scene').some(t=>t.id==='scene.mesh'));
  const input=scene([polygon('lawn',[[10,10],[20,10],[20,20],[10,20]])]);
  const result=await executeAgentTool('scene.analyze',{scene:input,requirements:{criteria:[{id:'count',type:'object-count',kind:'green',min:1}]}});assert.equal(check(result,'count').status,'pass');
  const external=await executeAgentTool('blender.render',input);assert.equal(external.executed,false);assert.equal(external.status,'requires-executor');
  await assert.rejects(executeAgentTool('unknown-tool',input),/开发能力/);
  const mutated=listAgentTools();mutated[0].verification.scope='forged';assert.notEqual(listAgentTools()[0].verification.scope,'forged');
});
