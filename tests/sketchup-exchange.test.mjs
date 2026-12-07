import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeSketchUpExchange,parseSketchUpExchange,analyzeSketchUpExchange,sketchUpExchangeMesh,exportSketchUpOBJ,exportSketchUpSVG,SKETCHUP_EXCHANGE_LIMITS} from '../dist/core/sketchup-exchange.js';

const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const component=(id,name='组件')=>({id,name,kind:'component',tag:'结构参考',definitionGuid:'shared-definition'});
const face=(path=[],extra={})=>({id:'su:'+([...path.map(p=>p.id),'101'].join(':')),name:'合成三角面',tag:'A-WALL',sourceFaceId:'101',instancePath:path,transform:[...identity],positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2],frontMaterial:null,backMaterial:null,...extra});
const model=(objects=[face()])=>({format:'tensorarchitect-sketchup-exchange',version:1,name:'合成交换验证样例（未运行 SketchUp）',units:'m',coordinateSystem:'right-handed-z-up',source:{fileName:'synthetic.skp',sketchupVersion:'synthetic-fixture',exporterVersion:'test-fixture-1',exportedAt:'2026-12-07T12:00:00Z',modelGuid:'synthetic-model',savedFileSHA256:null,modifiedSinceSave:false,displayUnit:'LengthUnit=4'},options:{visibility:'all',textures:'metadata-only'},objects,diagnostics:[]});
const approx=(actual,expected,tol=1e-10)=>assert.ok(Math.abs(actual-expected)<=tol,`${actual} != ${expected}`);

test('strict exchange normalizes without mutation, retaining source and face/instance tags',()=>{
  const original=model([face([component('7')])]),snapshot=structuredClone(original),normalized=normalizeSketchUpExchange(original);
  assert.deepEqual(original,snapshot);assert.deepEqual(normalizeSketchUpExchange(normalized),normalized);
  normalized.objects[0].positions[0]=9;assert.equal(original.objects[0].positions[0],0);
  assert.equal(original.objects[0].instancePath[0].tag,'结构参考');assert.equal(original.objects[0].tag,'A-WALL');
  const result=analyzeSketchUpExchange(original);assert.equal(result.status,'reference-ready');assert.equal(result.skpParsedInBrowser,false);assert.equal(result.engineeringApproved,false);approx(result.surfaceAreaM2,.5);
});

test('cumulative rotation, nonuniform scale and metre translation produce independently known bounds and area',()=>{
  const matrix=[0,2,0,0,-3,0,0,0,0,0,1,0,10,20,30,1];
  const m=model([face([component('7'),component('8')],{transform:matrix})]);
  const mesh=sketchUpExchangeMesh(m);assert.deepEqual(mesh.vertices,[[10,20,30],[10,22,30],[7,20,30]]);assert.deepEqual(mesh.bounds,{min:[7,20,30],max:[10,22,30],width:3,depth:2,height:0});approx(mesh.objects[0].surfaceAreaM2,3);
  assert.equal(mesh.objects[0].instancePath.length,2);assert.equal(mesh.groups[0].count,3);
});

test('reflection reverses triangle winding while retaining source front-side orientation and area',()=>{
  const matrix=[-2,0,0,0,0,3,0,0,0,0,1,0,10,20,0,1],m=model([face([],{transform:matrix})]);
  const mesh=sketchUpExchangeMesh(m);assert.deepEqual(mesh.indices,[0,2,1]);assert.equal(mesh.objects[0].mirrored,true);approx(mesh.objects[0].surfaceAreaM2,3);
  const [a,b,c]=mesh.indices.map(i=>mesh.vertices[i]);assert.ok((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])>0);
  assert.equal(analyzeSketchUpExchange(m).counts.mirroredObjects,1);
});

test('two instances of the same face remain separate, with different world locations',()=>{
  const translated=[...identity];translated[12]=5;
  const m=model([face([component('10')]),face([component('11')],{transform:translated})]),mesh=sketchUpExchangeMesh(m);
  assert.deepEqual(mesh.objects.map(o=>o.id),['su:10:101','su:11:101']);assert.equal(mesh.faces[1].objectId,'su:11:101');assert.deepEqual(mesh.vertices[3],[5,0,0]);approx(analyzeSketchUpExchange(m).surfaceAreaM2,1);
  const duplicate=model([face([component('10')]),face([component('10')])]);assert.throws(()=>normalizeSketchUpExchange(duplicate),/重复/);
  const forged=face();forged.id='su:999';assert.throws(()=>normalizeSketchUpExchange(model([forged])),/完整实例路径/);
});

test('explicit annular face tessellation keeps its hole and measured area through JSON, mesh and OBJ',()=>{
  // Independently specified 4x4 square minus a central 2x2 square: exact area=12.
  const positions=[[0,0,0],[4,0,0],[4,4,0],[0,4,0],[1,1,0],[3,1,0],[3,3,0],[1,3,0]].flat();
  const indices=[0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7];
  const raw=model([face([],{name:'4 m 方形面，中心 2 m 孔',positions,indices})]);
  const parsed=parseSketchUpExchange(JSON.stringify(raw)),mesh=sketchUpExchangeMesh(parsed);approx(analyzeSketchUpExchange(parsed).surfaceAreaM2,12);assert.equal(mesh.faces.length,8);
  const cross=(a,b,p)=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
  for(const f of mesh.faces){const [a,b,c]=f.indices.map(i=>mesh.vertices[i]),signs=[cross(a,b,[2,2]),cross(b,c,[2,2]),cross(c,a,[2,2])];assert.ok(!(signs.every(v=>v>=0)||signs.every(v=>v<=0)),'central hole must not be filled');}
  const obj=exportSketchUpOBJ(parsed);assert.equal(obj.split('\n').filter(l=>l.startsWith('v ')).length,8);assert.equal(obj.split('\n').filter(l=>l.startsWith('f ')).length,8);
});

test('actual inch conversion is explicit in protocol example: one inch square measures .0254 metres',()=>{
  const m=model([face([],{positions:[0,0,0,.0254,0,0,.0254,.0254,0,0,.0254,0],indices:[0,1,2,0,2,3]})]);
  const r=analyzeSketchUpExchange(m);approx(r.bounds.width,.0254);approx(r.surfaceAreaM2,.00064516);
  assert.throws(()=>normalizeSketchUpExchange({...m,units:'in'}),/米制/);assert.throws(()=>normalizeSketchUpExchange({...m,coordinateSystem:'y-up'}),/坐标系/);
});

test('material properties and inherited source survive; texture maps are never claimed to be included',()=>{
  const frontMaterial={name:'玻璃 & 金属',color:[.2,.4,.7,.35],source:'instance',texture:{fileName:'glass.png',widthMetres:2,heightMetres:3}};
  const m=model([face([],{frontMaterial})]),n=normalizeSketchUpExchange(m),r=analyzeSketchUpExchange(m);
  assert.deepEqual(n.objects[0].frontMaterial,frontMaterial);assert.equal(r.counts.texturedFaces,1);assert.deepEqual(sketchUpExchangeMesh(m).groups[0].color,frontMaterial.color);
  const bad=structuredClone(m);bad.objects[0].frontMaterial.color[3]=2;assert.throws(()=>normalizeSketchUpExchange(bad),/RGBA/);
});

test('unsaved changes and visibility restrictions remain visible in the intake report',()=>{
  const m=model();m.options.visibility='visible';m.source.savedFileSHA256='a'.repeat(64);m.source.modifiedSinceSave=true;
  const r=analyzeSketchUpExchange(m);assert.ok(r.diagnostics.some(d=>d.code==='unsaved-model-changes'));assert.ok(r.diagnostics.some(d=>d.code==='visibility-filtered'));assert.equal(r.source.modifiedSinceSave,true);
  m.diagnostics.push({severity:'error',code:'incomplete-source',message:'源模型存在未处理项',count:1});assert.equal(analyzeSketchUpExchange(m).status,'requires-correction');
});

test('invalid transforms, indices, non-finite values and collapsed geometry are rejected before preview',()=>{
  const cases=[o=>o.transform[15]=2,o=>o.transform[3]=.1,o=>o.transform[0]=0,o=>o.indices[2]=99,o=>o.indices[2]=1,o=>o.positions[0]=Infinity,o=>o.positions[0]='1',o=>o.positions[7]=0,o=>o.transform[12]=1e6+1,o=>o.indices.push(0)];
  for(const mutate of cases){const m=model();mutate(m.objects[0]);assert.throws(()=>normalizeSketchUpExchange(m));}
  const worldOverflow=model();worldOverflow.objects[0].transform[0]=1e6;worldOverflow.objects[0].transform[12]=100;assert.throws(()=>normalizeSketchUpExchange(worldOverflow),/世界坐标/);
});

test('empty input, oversize object/vertex arrays and unknown approval fields cannot produce readiness',()=>{
  assert.throws(()=>normalizeSketchUpExchange(model([])),/数量/);
  assert.throws(()=>normalizeSketchUpExchange({...model(),engineeringApproved:true}),/未知字段/);
  const top=JSON.parse(JSON.stringify(model()));Object.defineProperty(top,'__proto__',{value:{polluted:true},enumerable:true});assert.throws(()=>normalizeSketchUpExchange(top),/未知字段/);
  assert.throws(()=>normalizeSketchUpExchange(model(Array(SKETCHUP_EXCHANGE_LIMITS.objects+1).fill(face()))),/数量/);
  const long=model();long.objects[0].positions=Array(SKETCHUP_EXCHANGE_LIMITS.vertices*3+3).fill(0);assert.throws(()=>normalizeSketchUpExchange(long),/数量/);
  const deep=model();deep.objects[0].instancePath=Array.from({length:33},(_,i)=>component(String(i+1)));assert.throws(()=>normalizeSketchUpExchange(deep),/数量/);
  assert.throws(()=>parseSketchUpExchange('bad json'),/有效 JSON/);
});

test('source metadata is bounded, rejects paths/control characters, and is not a fabricated parse certificate',()=>{
  for(const field of ['fileName','modelGuid','exportedAt','savedFileSHA256']){const m=model();m.source[field]=field==='fileName'?'C:\\private\\model.skp':field==='modelGuid'?'a\nb':field==='exportedAt'?'yesterday':'x'.repeat(64);assert.throws(()=>normalizeSketchUpExchange(m));}
  const m=model();m.source.modifiedSinceSave='false';assert.throws(()=>normalizeSketchUpExchange(m),/布尔/);
});

test('SVG projects real triangles, escapes project names, and labels itself as reference geometry',()=>{
  const m=model();m.name='<script>alert(1)</script>';const svg=exportSketchUpSVG(m);
  assert.ok(svg.includes('&lt;script&gt;'));assert.equal(svg.includes('<script>'),false);assert.ok(svg.includes('<polygon'));assert.ok(svg.includes('米制参考网格'));
  assert.ok(exportSketchUpSVG(m,{view:'plan'}).includes('参考俯视'));assert.throws(()=>exportSketchUpSVG(m,{view:'approved-plan'}),/只支持/);
});

test('plan preview draws higher surfaces last instead of sorting by horizontal position',()=>{
  const low=face([component('1')],{positions:[100,100,0,101,100,0,100,101,0]});
  const high=face([component('2')],{positions:[0,0,10,1,0,10,0,1,10]});
  const svg=exportSketchUpSVG(model([high,low]),{view:'plan'});
  assert.ok(svg.indexOf('<title>su:1:101</title>')<svg.indexOf('<title>su:2:101</title>'));
});

test('committed synthetic exchange example is readable and explicitly distinct from desktop execution',()=>{
  const example=JSON.parse(readFileSync(new URL('../examples/sketchup-exchange/courtyard-reference.json',import.meta.url),'utf8'));
  const r=analyzeSketchUpExchange(example);assert.ok(example.source.sketchupVersion.includes('synthetic'));assert.equal(r.skpParsedInBrowser,false);assert.ok(r.counts.triangles>0);assert.equal(r.engineeringApproved,false);
});
