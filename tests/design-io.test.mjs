import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DEFAULT_SCENE, normalizeScene, sceneKey } from '../dist/core/facade-scene.js';
import { evaluateScene } from '../dist/core/facade-solver.js';
import { DEFAULT_APPEARANCE, normalizeDesignState } from '../dist/core/design-agent.js';
import { createFacadeProject, validateFacadeProject, parseFacadeProject, serializeFacadeProject, exportDesignSVG, exportDesignJSON, exportDesignNotes, createRunManifest, createDelivery, exportFacadeReport } from '../dist/core/facade-io.js';

const clone=value=>JSON.parse(JSON.stringify(value));
const scene=normalizeScene(DEFAULT_SCENE),result=evaluateScene(scene,{quality:'draft'});
const hash=value=>createHash('sha256').update(value).digest('hex');
const designed=()=>{
  const p=createFacadeProject(scene);
  p.currentDesign=normalizeDesignState({appearance:{...clone(DEFAULT_APPEARANCE),wall:'#e4d8c2',pattern:'vertical',accentWindowIds:['W01','W04']},
    brief:'让主次与窗洞口比例保持清楚。',scope:'concept',name:'庭院节奏',intent:'上下一致的竖向节奏。',composition:{rhythm:'重复窗中心',hierarchy:'入口重点',proportion:'既有开窗比例'},tradeoffs:['明亮墙面需要维护。'],unverified:['构造和材料样板待验证。']},p.current);
  p.saved=[{id:'saved-design',name:'庭院节奏',scene:clone(p.current),design:clone(p.currentDesign),createdAt:p.updatedAt}];
  return p;
};

test('old v0.2 projects acquire neutral design defaults without changing their physical scene',()=>{
  const old=createFacadeProject(scene);delete old.currentDesign;delete old.baselineDesign;delete old.designRuns;
  old.saved=[{id:'legacy-saved',name:'旧方案',scene:clone(scene),createdAt:old.updatedAt}];
  const parsed=parseFacadeProject(JSON.stringify(old));
  assert.equal(sceneKey(parsed.current),sceneKey(scene));assert.deepEqual(parsed.currentDesign.appearance,DEFAULT_APPEARANCE);
  assert.equal(parsed.currentDesign.provenance,null);assert.equal(parsed.currentDesign.brief,'');assert.deepEqual(parsed.designRuns,[]);
  assert.deepEqual(parsed.saved[0].design,normalizeDesignState({},scene));
  parsed.currentDesign.appearance.wall='#ffffff';assert.notEqual(parsed.baselineDesign.appearance.wall,'#ffffff');
});

test('current, baseline and saved aesthetics survive project roundtrip independently',()=>{
  const p=designed();p.baselineDesign.appearance.wall='#101010';p.saved[0].design.appearance.wall='#202020';
  const parsed=parseFacadeProject(serializeFacadeProject(p));
  assert.deepEqual(parsed,p);assert.equal(parsed.currentDesign.appearance.wall,'#e4d8c2');assert.equal(parsed.baselineDesign.appearance.wall,'#101010');
  assert.equal(parsed.saved[0].design.appearance.wall,'#202020');
  p.currentDesign.apiKey='secret';assert.throws(()=>validateFacadeProject(p),/未知/);
});

test('project rejects invalid appearance references and silently dropped design data',()=>{
  const p=designed();p.currentDesign.appearance.accentWindowIds=['not-a-current-window'];
  assert.throws(()=>validateFacadeProject(p),/不属于当前场景/);
  const saved=designed();saved.saved[0].design.provenance={apiKey:'secret'};
  assert.throws(()=>validateFacadeProject(saved));
  const missing=designed();missing.currentDesign.scope='building';assert.throws(()=>validateFacadeProject(missing),/设计范围/);
});

test('design elevation aperture positions and dimensions derive from the actual scene',()=>{
  const p=designed(),svg=exportDesignSVG(p.current,p.currentDesign.appearance),scale=Math.min(920/scene.facade.width,460/scene.facade.height),left=(1100-scene.facade.width*scale)/2;
  const apertures=[...svg.matchAll(/<g data-window-id="([^"]+)">\s*<rect data-aperture="true" x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)" fill="([^"]+)" stroke="([^"]+)"/g)];
  assert.equal(apertures.length,scene.windows.length);
  for(const row of apertures){const w=scene.windows.find(w=>w.id===row[1]);
    for(const [actual,expected] of [[+row[2],left+w.u*scale],[+row[3],580-(w.v+w.height)*scale],[+row[4],w.width*scale],[+row[5],w.height*scale]])assert.ok(Math.abs(actual-expected)<.0001);
    assert.equal(row[6],p.currentDesign.appearance.glazing);assert.equal(row[7],['W01','W04'].includes(w.id)?p.currentDesign.appearance.accent:p.currentDesign.appearance.frame);
  }
  assert.match(svg,/不模拟光影/);assert.match(svg,/真实窗洞口/);assert.match(svg,/#e4d8c2/);
});

test('exported finish lines retain the preview rhythm and frame colour at different facade sizes',()=>{
  const attrs=element=>Object.fromEntries([...element.matchAll(/([\w-]+)="([^"]*)"/g)].map(match=>[match[1],match[2]]));
  for(const factor of [1,10])for(const pattern of ['none','horizontal','vertical','grid']){
    const s=clone(scene);s.facade.width*=factor;s.facade.height*=factor;
    const appearance={...clone(DEFAULT_APPEARANCE),pattern,frame:'#123456',accent:'#ab4512'},before=clone(s);
    const svg=exportDesignSVG(s,appearance),wall=svg.split('<g data-window-id=')[0];
    const lines=[...wall.matchAll(/<line\b[^>]*\/>/g)].map(match=>attrs(match[0]));
    const horizontal=lines.filter(line=>line.y1===line.y2),vertical=lines.filter(line=>line.x1===line.x2);
    const scale=Math.min(920/s.facade.width,460/s.facade.height),left=(1100-s.facade.width*scale)/2;
    assert.equal(lines.length,horizontal.length+vertical.length);
    assert.equal(horizontal.length>0,['horizontal','grid'].includes(pattern));
    assert.equal(vertical.length>0,['vertical','grid'].includes(pattern));
    horizontal.forEach((line,i)=>{
      assert.ok(Math.abs((580-Number(line.y1))/scale-(i+1)*.55)<.0001);
      assert.ok(Math.abs(Number(line.x1)-left)<.0001);
      assert.ok(Math.abs(Number(line.x2)-(left+s.facade.width*scale))<.0001);
    });
    vertical.forEach((line,i)=>{
      assert.ok(Math.abs((Number(line.x1)-left)/scale-(i+1)*.6)<.0001);
      assert.equal(Number(line.y1),580);
      assert.ok(Math.abs(Number(line.y2)-(580-s.facade.height*scale))<.0001);
    });
    for(const line of lines){assert.equal(line.stroke,appearance.frame);assert.equal(Number(line.opacity),.13);}
    assert.deepEqual(s,before);
  }
});

test('exported accent windows use the preview accent for frames and every existing shade edge',()=>{
  const s=clone(scene);for(const w of s.windows.slice(0,2)){w.leftFin=.3;w.rightFin=.9;}
  s.windows.at(-1).overhang=0;
  const before=clone(s),physicalKey=sceneKey(s),appearance={...clone(DEFAULT_APPEARANCE),pattern:'none',frame:'#123456',shade:'#345678',accent:'#ab4512',accentWindowIds:['W01']};
  const svg=exportDesignSVG(s,appearance),scale=Math.min(920/s.facade.width,460/s.facade.height),left=(1100-s.facade.width*scale)/2;
  const attrs=element=>Object.fromEntries([...element.matchAll(/([\w-]+)="([^"]*)"/g)].map(match=>[match[1],match[2]]));
  const groups=[...svg.matchAll(/<g data-window-id="([^"]+)">([\s\S]*?)<\/g>/g)];
  assert.equal(groups.length,s.windows.length);
  for(const [,id,body] of groups){
    const w=s.windows.find(window=>window.id===id),accented=id==='W01',frame=attrs(body.match(/<rect\b[^>]*\/>/)[0]);
    assert.equal(frame.stroke,accented?appearance.accent:appearance.frame);
    const edges=[...body.matchAll(/<line\b[^>]*\/>/g)].map(match=>attrs(match[0]));
    const expected=[];
    if(w.overhang>0)expected.push([w.u,w.v+w.height,w.u+w.width,w.v+w.height]);
    if(w.leftFin>0)expected.push([w.u,w.v,w.u,w.v+w.height]);
    if(w.rightFin>0)expected.push([w.u+w.width,w.v,w.u+w.width,w.v+w.height]);
    assert.equal(edges.length,expected.length);
    edges.forEach((edge,i)=>{
      assert.equal(edge.stroke,accented?appearance.accent:appearance.shade);
      const [u0,v0,u1,v1]=expected[i];
      for(const [actual,value] of [[edge.x1,left+u0*scale],[edge.y1,580-v0*scale],[edge.x2,left+u1*scale],[edge.y2,580-v1*scale]])assert.ok(Math.abs(Number(actual)-value)<.0001);
    });
  }
  assert.deepEqual(s,before);assert.equal(sceneKey(s),physicalKey);
});

test('design files retain real geometry and escape untrusted narrative without claiming a model run',()=>{
  const p=designed();p.name='<img src=x>';p.current.name='A < B & "C"';p.currentDesign.intent='<script>alert(1)</script>';
  p.currentDesign.appearance.materialIntent=['</li><iframe src=x>'];
  const json=JSON.parse(exportDesignJSON(p)),notes=exportDesignNotes(p),svg=exportDesignSVG(p.current,p.currentDesign.appearance);
  assert.deepEqual(json.scene,p.current);assert.deepEqual(json.design,p.currentDesign);assert.equal(json.composition.windowCount,p.current.windows.length);
  assert.match(notes,/&lt;script&gt;/);assert.doesNotMatch(notes,/<script|<iframe|<img/);assert.match(notes,/default-src 'none'/);
  assert.match(notes,/未记录模型调用来源/);assert.match(notes,/不表示整个设计的改善/);assert.match(svg,/A &lt; B &amp; &quot;C&quot;/);
});

test('delivery hashes design JSON, SVG and notes and captures appearance before any asynchronous digest',async()=>{
  const p=designed(),original=clone(p.currentDesign),promise=createDelivery(p,result,{sourceRevision:'design-test'});
  p.currentDesign.appearance.wall='#000000';p.currentDesign.intent='下载过程中编辑';
  const delivery=await promise,files=new Map(delivery.files.map(f=>[f.name,f.content]));
  for(const name of ['design.json','design-elevation.svg','design-notes.html']){
    assert.ok(files.has(name));const record=delivery.manifest.files.find(f=>f.name===name);assert.equal(record.sha256,hash(files.get(name)));assert.equal(record.sizeBytes,Buffer.byteLength(files.get(name)));
  }
  assert.equal(delivery.manifest.design.sha256,hash(files.get('design.json')));assert.deepEqual(delivery.manifest.design.current,original);
  assert.equal(JSON.parse(files.get('design.json')).design.appearance.wall,'#e4d8c2');assert.match(files.get('design-elevation.svg'),/#e4d8c2/);
  assert.doesNotMatch(files.get('design-notes.html'),/下载过程中编辑/);
  assert.equal(delivery.manifest.input.physicalSceneSHA256,hash(sceneKey(scene)));
  assert.equal(delivery.manifest.files.length,delivery.files.length-1);
});

test('design edits require a new manifest while retaining the same valid physical solver result',async()=>{
  const p=designed(),manifest=await createRunManifest(p,result);p.currentDesign.appearance.wall='#000000';
  assert.equal(sceneKey(p.current),result.sceneKey);
  assert.throws(()=>exportFacadeReport(p,result,manifest),/设计状态不一致/);
  const updated=await createRunManifest(p,result);assert.notEqual(updated.design.sha256,manifest.design.sha256);
  assert.equal(updated.result.sha256,manifest.result.sha256);
});
