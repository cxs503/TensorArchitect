import test from 'node:test';
import assert from 'node:assert/strict';
import {createPhotoStairProject,buildPhotoStairModel} from '../dist/core/photo-reconstruction.js';
import {normalizePhotoDrawingSettings,buildPhotoDrawingSet,exportPhotoDrawingDXF} from '../dist/core/photo-drawing-set.js';

const near=(a,b,tolerance=1e-5)=>assert.ok(Math.abs(a-b)<=tolerance,`${a} != ${b}`);
function edited() {
  const p=createPhotoStairProject();
  for(const [key,value] of Object.entries({totalRise:4480,flightWidth:1700,treadDepth:320,riserCount1:12,riserCount2:16,landingDepth:1650}))p.parameters[key].value=value;
  return p;
}
function parseDXF(text) {
  const raw=text.trimEnd().split('\n'),result=[];let entity=null,inEntities=false;
  for(let i=0;i<raw.length;i+=2) {
    const code=Number(raw[i]),value=raw[i+1];
    if(code===2&&value==='ENTITIES'){inEntities=true;continue;}
    if(!inEntities)continue;
    if(code===0) {
      if(entity)result.push(entity);
      if(['ENDSEC','EOF'].includes(value)){entity=null;inEntities=false;continue;}
      entity={type:value,fields:{}};
    } else if(entity)entity.fields[code]=value;
  }
  return result;
}

test('six repeatable A3 sheets retain provisional dimensions while exposing real paper scales',()=>{
  const project=createPhotoStairProject(),original=structuredClone(project),settings={revision:'R03',issueDate:'2026-12-08',revisionNote:'复测前参数版'};
  const set=buildPhotoDrawingSet(project,settings);
  assert.deepEqual(project,original);
  assert.equal(set.sheets.length,6);
  assert.deepEqual(set.sheets.map(s=>s.id),['A-001','A-101','A-201','A-301','A-501','A-502']);
  assert.equal(set.constructionReady,false);assert.equal(set.engineeringApproved,false);
  assert.equal(set.review.counts.assumed,18);
  for(const sheet of set.sheets) {
    assert.match(sheet.svg,/width="420mm" height="297mm" viewBox="0 0 420 297"/);
    assert.match(sheet.svg,/R03/);assert.match(sheet.svg,/尺寸与做法待核定/);
    assert.ok(sheet.svg.includes(set.modelFingerprint));
    if(sheet.view!=='notes') {
      assert.equal(typeof sheet.scale,'number');
      assert.equal(sheet.scaleLabel,'1:'+sheet.scale);
      assert.match(sheet.svg,new RegExp('data-scale-denominator="'+sheet.scale+'"'));
      const ruler=sheet.svg.match(/<line[^>]*data-scale-bar="50mm"[^>]*>/)?.[0];
      assert.ok(ruler,'A graphic scale bar is present in the actual vector output');
      const value=key=>Number(ruler.match(new RegExp(key+'="([^"]+)"'))[1]);
      near(value('x2')-value('x1'),50);
      near(value('y2')-value('y1'),0);
      assert.equal(sheet.scaleBar.modelLengthMm,50*sheet.scale);
      const {min,max}=sheet.layout.diagramBounds,box=sheet.layout.availableBox;
      assert.ok(min[0]>=box.x-1e-5&&min[1]>=box.y-1e-5);
      assert.ok(max[0]<=box.x+box.width+1e-5&&max[1]<=box.y+box.height+1e-5);
    }
  }
  assert.deepEqual(buildPhotoDrawingSet(project,settings),set,'no timestamp or mutable global state changes repeat exports');
  set.sheets[1].svg='corrupted by caller';
  assert.notEqual(buildPhotoDrawingSet(project,settings).sheets[1].svg,'corrupted by caller');
});

test('actual SVG line coordinates and DXF model-space lengths remain dimensionally correct',()=>{
  const p=edited(),set=buildPhotoDrawingSet(p,{revision:'R04'}),plan=set.sheets.find(s=>s.view==='plan');
  // Measure one exported tread line in SVG paper coordinates, independently of
  // the separately returned layout metadata or text labels.
  const index=plan.drawing.lines.findIndex(l=>l.layer==='TREAD'&&Math.abs(l.b[0]-l.a[0])===1700);
  const tag=plan.svg.match(new RegExp('<line[^>]*data-model-line="'+index+'"[^>]*>'))?.[0];
  assert.ok(tag);
  const attr=k=>Number(tag.match(new RegExp(k+'="([^"]+)"'))[1]);
  near(Math.hypot(attr('x2')-attr('x1'),attr('y2')-attr('y1')),1700/plan.scale);
  const elevation=set.sheets.find(s=>s.view==='elevation');
  const dimension=elevation.svg.match(/<line[^>]*data-dimension="total-rise"[^>]*>/)?.[0];
  assert.ok(dimension);
  const dimAttr=k=>Number(dimension.match(new RegExp(k+'="([^"]+)"'))[1]);
  near(Math.abs(dimAttr('y2')-dimAttr('y1')),4480/elevation.scale);
  const dxf=exportPhotoDrawingDXF(p,{revision:'R04'}),entities=parseDXF(dxf);
  assert.match(dxf,/\$INSUNITS\n70\n4/);
  assert.ok(entities.filter(e=>e.type==='LINE'&&e.fields[8]==='TREAD').some(e=>Math.abs(Number(e.fields[11])-Number(e.fields[10])-1700)<1e-5));
  assert.ok(entities.filter(e=>e.type==='LINE'&&e.fields[8]==='DIMENSIONS').some(e=>Math.abs(Math.abs(Number(e.fields[21])-Number(e.fields[20]))-4480)<1e-5));
  assert.ok(entities.some(e=>e.type==='TEXT'&&e.fields[1]==='4480*'));
  const scaleLines=entities.filter(e=>e.type==='LINE'&&e.fields[8]==='SCALE');
  assert.ok(scaleLines.some(e=>Math.abs(Number(e.fields[11])-Number(e.fields[10])-50*plan.scale)<1e-5));
});

test('asymmetric flight and width edits propagate to plan chains, level marks, details and all revision metadata',()=>{
  const before=buildPhotoDrawingSet(createPhotoStairProject()),p=edited(),model=buildPhotoStairModel(p),after=buildPhotoDrawingSet(p,{revision:'R02',revisionNote:'更新层高、梯宽、踏深及两跑级数'});
  assert.notEqual(before.modelFingerprint,after.modelFingerprint);
  assert.notEqual(before.drawingFingerprint,after.drawingFingerprint);
  const plan=after.sheets.find(s=>s.view==='plan').drawing;
  near(plan.dimensions.find(d=>d.id==='overall-width').value,3600);
  near(plan.dimensions.find(d=>d.id==='first-flight-run').value,11*320);
  near(plan.dimensions.find(d=>d.id==='second-flight-run').value,15*320);
  near(plan.levels[0].value,12*160);
  const step=after.sheets.find(s=>s.view==='step').drawing;
  near(step.dimensions.find(d=>d.id==='riser-height').value,160);
  near(step.dimensions.find(d=>d.id==='tread-depth').value,320);
  const guard=after.sheets.find(s=>s.view==='railing').drawing;
  const intervals=Math.ceil(1650/p.parameters.barSpacing.value);
  near(guard.dimensions.find(d=>d.id==='actual-axis-pitch').value,1650/intervals,1e-6);
  // The rendered guard segment is the same middle-side segment as the model,
  // including uneven divisions, rather than a generic capped-length sample.
  const bars=model.objects.filter(o=>o.id.startsWith('guard-middle-side-1-bar-'));
  const ys=bars.map(o=>(Math.min(...o.vertices.map(v=>v[1]))+Math.max(...o.vertices.map(v=>v[1])))/2).sort((a,b)=>a-b);
  if(ys.length>1)near(ys[1]-ys[0],1650/intervals);
  for(const sheet of after.sheets)assert.match(sheet.svg,/R02/);
  assert.equal(after.review.counts.measured,0);
});

test('explicit scales retain physical magnification and reject drawing plus annotation overflow',()=>{
  const p=createPhotoStairProject(),auto=buildPhotoDrawingSet(p);
  assert.throws(()=>buildPhotoDrawingSet(p,{mainScale:20}),/超出 A3/);
  assert.throws(()=>buildPhotoDrawingSet(p,{detailScale:2}),/超出 A3/);
  const fixed=buildPhotoDrawingSet(p,{mainScale:100,detailScale:25});
  for(const s of fixed.sheets.filter(s=>['plan','elevation','section'].includes(s.view)))assert.equal(s.scale,100);
  for(const s of fixed.sheets.filter(s=>['step','railing'].includes(s.view)))assert.equal(s.scale,25);
  const small=auto.sheets.find(s=>s.view==='plan'),large=fixed.sheets.find(s=>s.view==='plan');
  const firstLine=s=>s.svg.match(/<line[^>]*data-model-line="0"[^>]*>/)[0];
  const length=t=>Math.hypot(Number(t.match(/x2="([^"]+)"/)[1])-Number(t.match(/x1="([^"]+)"/)[1]),Number(t.match(/y2="([^"]+)"/)[1])-Number(t.match(/y1="([^"]+)"/)[1]));
  near(length(firstLine(small))/length(firstLine(large)),large.scale/small.scale);
});

test('measurement status survives drafting, indexes resolve, and no hidden connection design is invented',()=>{
  const p=createPhotoStairProject();
  p.evidence.push({id:'M01',kind:'measurement',fileName:'survey.txt',description:'现场记录的层高',locationVerified:true});
  p.parameters.totalRise={value:4480,status:'measured',source:'现场记录',evidenceIds:['M01']};
  const set=buildPhotoDrawingSet(p,{drawingPrefix:'LT'}),ids=new Set(set.sheets.map(s=>s.id));
  const e=set.sheets.find(s=>s.view==='elevation').drawing;
  assert.equal(e.dimensions.find(d=>d.id==='total-rise').text,'4480');
  assert.equal(e.dimensions.find(d=>d.id==='lower-rise').sourceStatus,'provisional','derived heights still depend on provisional counts');
  for(const s of set.sheets)for(const r of s.drawing?.references??[])assert.ok(ids.has(r.sheetId),r.sheetId);
  assert.match(set.sheets.find(s=>s.view==='section').title,/第一跑及平台/);
  assert.match(set.sheets.find(s=>s.view==='plan').notes.join(' '),/几何宽度/);
  assert.match(set.sheets.find(s=>s.view==='railing').notes.join(' '),/轴距上限/);
  const railing=set.sheets.find(s=>s.view==='railing');
  assert.match(railing.notes.join(' '),/栏杆与扶手高度按扁条中心计；顶面高另加半厚度/);
  assert.match(railing.drawing.dimensions.find(d=>d.id==='guard-height').text,/中心高/);
  assert.match(railing.drawing.dimensions.find(d=>d.id==='handrail-height').text,/中心高/);
  assert.match(set.sheets.find(s=>s.view==='step').notes.join(' '),/配筋.*待/);
  assert.equal(set.constructionReady,false);
  assert.equal(set.engineeringApproved,false);
});

test('drawing settings validate dates/scales and escape project metadata in every SVG',()=>{
  assert.equal(normalizePhotoDrawingSettings({date:'2028-02-29',scale:'50'}).issueDate,'2028-02-29');
  assert.equal(normalizePhotoDrawingSettings({scale:'50'}).mainScale,50);
  for(const invalid of [{issueDate:'2026-02-29'},{mainScale:0},{detailScale:3},{revision:'R01\n0\nLINE'},{drawingPrefix:'../A'},{paperSize:'A0'},{scale:50,mainScale:100}])assert.throws(()=>normalizePhotoDrawingSettings(invalid));
  const p=createPhotoStairProject();p.name='<script>alert("x")</script> & <img onerror="bad">';
  const set=buildPhotoDrawingSet(p,{revision:'<R1>',revisionNote:'<script>test</script>',projectNumber:'A&B'});
  for(const sheet of set.sheets){assert.ok(!sheet.svg.includes('<script>'));assert.ok(!sheet.svg.includes('<img '));assert.ok(sheet.svg.includes('&lt;script&gt;'));assert.ok(sheet.svg.includes('&lt;R1&gt;'));assert.ok(sheet.svg.includes('A&amp;B'));}
});
