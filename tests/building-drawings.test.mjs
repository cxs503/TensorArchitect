import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {createBuildingProject,normalizeBuildingProject} from '../dist/core/building-project.js';
import {createBuildingDrawingSet,createBuildingDrawingView,exportBuildingDXF,buildingDrawingFileId} from '../dist/core/building-drawings.js';
import {createBuildingDelivery,exportBuildingOBJ,serializeBuildingProject,parseBuildingProject,BUILDING_PROJECT_MAX_BYTES} from '../dist/core/building-io.js';

const root=path.resolve(import.meta.dirname,'..');
const python=process.env.PYTHON||'python';
const validatorScript=`import importlib.util,json,sys\nspec=importlib.util.spec_from_file_location('delivery_validator','scripts/validate-building-files.py');v=importlib.util.module_from_spec(spec);spec.loader.exec_module(v)\ndata=json.load(sys.stdin)\ntry:\n report=v.validate_drawings({k:s.encode('utf-8') for k,s in data['files'].items()},data['project'],required_dxf=True)\n print(json.dumps(report))\nexcept Exception as error:\n print(type(error).__name__+': '+str(error),file=sys.stderr);sys.exit(1)\n`;
function checkDrawings(project,files) {
  return spawnSync(python,['-c',validatorScript],{cwd:root,input:JSON.stringify({project,files}),encoding:'utf8',maxBuffer:4*1024*1024});
}
function drawingFiles(project,options={}) {
  const d=createBuildingDrawingSet(project,options);
  const files=Object.fromEntries(d.sheets.flatMap(s=>[[s.filename,s.svg],[s.dxfFilename,s.dxf]]));
  files['drawing-index.json']=JSON.stringify(d.index);files['drawing-book.html']=d.html;
  return {drawingSet:d,files};
}
function shiftFirstOpeningDXF(content,{type='LWPOLYLINE',role='opening-elevation'}={}) {
  const rows=content.trimEnd().split('\n');
  for(let start=0;start<rows.length;start+=2) {
    if(rows[start]!=='0'||rows[start+1]!==type)continue;
    let end=start+2;while(end<rows.length&&rows[end]!=='0')end+=2;
    if(!rows.slice(start,end).includes('role='+role))continue;
    for(let i=start;i<end;i+=2)if(rows[i]==='10'||(type==='LINE'&&rows[i]==='11'))rows[i+1]=String(Number(rows[i+1])+100);
    return rows.join('\n')+'\n';
  }
  throw new Error('No opening rectangle found for negative fixture');
}

test('drawing set supplies measured CAD entities and one declared A3 page per view',()=>{
  const p=createBuildingProject(),before=structuredClone(p),d=createBuildingDrawingSet(p);
  assert.equal(d.sheets.length,1+p.levels.length+p.buildings.length*6);
  assert.equal(d.units,'mm');assert.equal(d.index.engineeringApproved,false);
  assert.deepEqual(d.sheets.map(s=>s.view.kind),['site','plan','plan','elevation','elevation','elevation','elevation','section','section']);
  for(const sheet of d.sheets) {
    assert.match(sheet.svg,/<svg[^>]*width="420mm" height="297mm" viewBox="0 0 420 297"/);
    assert.match(sheet.dxf,/\$INSUNITS\n70\n4\n/);
    assert.match(sheet.dxf,/1001\nTA_BUILDING\n/);
    assert.match(sheet.dxf,/projectId=/);
    assert.match(sheet.dxf,/role=drawing-subtitle/);
    assert.doesNotMatch(sheet.svg,/NaN|Infinity/);
  }
  assert.match(d.html,/@page\{size:A3 landscape;margin:0\}/);
  assert.match(d.html,/100%/);assert.deepEqual(p,before);
  assert.throws(()=>exportBuildingDXF(p,{kind:'plan',levelId:'missing'}),/楼层/);
  assert.throws(()=>exportBuildingDXF(p,{kind:'section',axis:'z'}),/剖切轴/);
  assert.throws(()=>createBuildingDrawingSet(p,{cutHeight:0}),/切高/);
});

test('plan cut height distinguishes a clerestory from a real cut opening',()=>{
  const p=createBuildingProject(),o=p.openings.find(o=>o.kind==='window'),wall=p.walls.find(w=>w.id===o.wallId);
  o.sill=wall.height-.2;o.height=.2;normalizeBuildingProject(p);
  const d=createBuildingDrawingView(p,{kind:'plan',levelId:wall.levelId,cutHeight:1.2});
  assert.equal(d.primitives.find(e=>e.objectId===o.id&&e.type==='polyline').role,'opening-overhead');
  const along=(o.offset+o.width/2),len=Math.hypot(wall.x2-wall.x1,wall.y2-wall.y1);
  const point=[(wall.x1+(wall.x2-wall.x1)*along/len)*1000,(wall.y1+(wall.y2-wall.y1)*along/len)*1000];
  assert.ok(d.primitives.filter(e=>e.objectId===wall.id&&e.role==='wall-cut').some(e=>{
    const xs=e.points.map(p=>p[0]),ys=e.points.map(p=>p[1]);return point[0]>Math.min(...xs)&&point[0]<Math.max(...xs)&&point[1]>Math.min(...ys)&&point[1]<Math.max(...ys);
  }),'material remains at the cut plane beneath a clerestory');
  const lower=createBuildingDrawingView(p,{kind:'plan',levelId:wall.levelId,cutHeight:o.sill+.1});
  assert.equal(lower.primitives.find(e=>e.objectId===o.id&&e.type==='polyline').role,'opening-cut');
});

test('large views select a declared fitting scale and preserve true model-space dimensions',()=>{
  const p=createBuildingProject();p.site.width=10000;p.site.depth=10000;
  const d=createBuildingDrawingSet(p,{preferredScale:50}),site=d.sheets[0];
  assert.ok(site.scale>50);assert.equal(site.scaleAdjusted,true);
  const boundary=site.primitives.find(e=>e.role==='site-boundary');
  assert.equal(Math.max(...boundary.points.map(p=>p[0])),10_000_000);
  for(const s of d.sheets)for(const e of s.primitives.filter(e=>e.type!=='text'))for(const [x,y]of e.points) {
    assert.ok(s.originX+x/s.scale>=10&&s.originX+x/s.scale<=410);
    assert.ok(s.originY-y/s.scale>=37&&s.originY-y/s.scale<=252);
  }
  assert.match(site.svg,/按图幅调整/);
});

test('legal punctuation IDs remain distinct in filenames and OBJ groups',()=>{
  const p=createBuildingProject(),old=p.walls.slice(0,2).map(w=>w.id);
  p.walls[0].id='A.B';p.walls[1].id='A:B';
  for(const o of p.openings){if(o.wallId===old[0])o.wallId='A.B';if(o.wallId===old[1])o.wallId='A:B';}
  const obj=exportBuildingOBJ(p);assert.match(obj,/^g wall_A\.B$/m);assert.match(obj,/^g wall_A:B$/m);
  assert.notEqual(buildingDrawingFileId('A.B'),buildingDrawingFileId('A:B'));
  assert.notEqual(buildingDrawingFileId('A.B'),buildingDrawingFileId('A_2eB'));
});

test('maximum-length legal IDs fit CAD XDATA and portable drawing filenames',async()=>{
  const p=createBuildingProject(),oldBuilding=p.buildings[0].id,newBuilding='B'+':'.repeat(79),oldLevel=p.levels[0].id,newLevel='L'+':'.repeat(79);
  p.buildings[0].id=newBuilding;
  for(const l of p.levels){if(l.buildingId===oldBuilding)l.buildingId=newBuilding;if(l.id===oldLevel)l.id=newLevel;}
  for(const wall of p.walls)if(wall.levelId===oldLevel)wall.levelId=newLevel;
  for(const space of p.spaces)if(space.levelId===oldLevel)space.levelId=newLevel;
  const d=await createBuildingDelivery(p);
  assert.ok(d.files.every(f=>Buffer.byteLength(f.name)<255));
  const check=checkDrawings(p,Object.fromEntries(d.files.map(f=>[f.name,f.content])));
  assert.equal(check.status,0,check.stderr);
});

test('an unfinished building keeps explicit empty sheets and does not prevent ZIP export',async()=>{
  const p=createBuildingProject();p.buildings.push({id:'B-EMPTY',name:'待建楼栋',x:50,y:10,width:4,depth:4,locked:false});
  const d=await createBuildingDelivery(p,{sourceRevision:'empty-building-test'});
  const index=JSON.parse(d.files.find(f=>f.name==='drawing-index.json').content);
  assert.equal(index.sheets.filter(s=>s.view.buildingId==='B-EMPTY'&&s.status==='no-levels').length,6);
  assert.ok(d.manifest.checks.some(c=>c.code==='building-empty'&&c.status==='fail'));
  assert.equal(d.manifest.engineeringApproved,false);
  const check=checkDrawings(p,Object.fromEntries(d.files.map(f=>[f.name,f.content])));
  assert.equal(check.status,0,check.stderr);
});

test('independent ezdxf/SVG reader measures doors, walls, paper, levels and actual stair cuts',async()=>{
  const p=createBuildingProject();
  p.buildings[0].x+=2.25;p.buildings[0].y+=1.125;p.site.northDegrees=37;
  for(const l of p.levels)l.elevation+=7.25;
  const wall=p.walls[0],length=Math.hypot(wall.x2-wall.x1,wall.y2-wall.y1);
  [wall.x1,wall.x2]=[wall.x2,wall.x1];[wall.y1,wall.y2]=[wall.y2,wall.y1];
  for(const opening of p.openings.filter(o=>o.wallId===wall.id))opening.offset=length-opening.offset-opening.width;
  const window=p.openings.find(o=>o.kind==='window'),host=p.walls.find(w=>w.id===window.wallId);window.sill=host.height-.2;window.height=.2;
  const delivery=await createBuildingDelivery(p,{sourceRevision:'measured-drawing-test'}),files=Object.fromEntries(delivery.files.map(f=>[f.name,f.content]));
  const check=checkDrawings(p,files);assert.equal(check.status,0,check.stderr);
  const report=JSON.parse(check.stdout);assert.equal(report.dxf.status,'passed');assert.equal(report.dxf.files,9);assert.equal(report.scaleChecks,9);assert.ok(report.measuredGeometryGroups>150);assert.equal(report.printBook,'passed');
});

test('independent reader rejects missing SVG openings and translated DXF openings even with valid syntax',async()=>{
  const p=createBuildingProject(),delivery=await createBuildingDelivery(p),original=Object.fromEntries(delivery.files.map(f=>[f.name,f.content]));
  const name='elevation-B01-south.svg',removed={...original};
  removed[name]=removed[name].replace(/<polygon\b[^>]*data-role="opening-elevation"[^>]*\/>/g,'');
  assert.notEqual(removed[name],original[name]);
  const missing=checkDrawings(p,removed);assert.notEqual(missing.status,0);assert.match(missing.stderr,/missing\/extra semantic geometry/);
  const moved={...original},dxfName='elevation-B01-south.dxf';moved[dxfName]=shiftFirstOpeningDXF(moved[dxfName]);
  const shifted=checkDrawings(p,moved);assert.notEqual(shifted.status,0);assert.match(shifted.stderr,/occupied region differs|bounds/);
  const wallMoved={...original};wallMoved[dxfName]=shiftFirstOpeningDXF(wallMoved[dxfName],{type:'LINE',role:'wall-elevation'});
  const badContour=checkDrawings(p,wallMoved);assert.notEqual(badContour.status,0);assert.match(badContour.stderr,/boundary/);
});

test('independent reader rejects changed dimension text, paper size and a divergent print book',async()=>{
  const p=createBuildingProject(),delivery=await createBuildingDelivery(p),original=Object.fromEntries(delivery.files.map(f=>[f.name,f.content]));
  const dimension={...original};dimension['plan-L01.svg']=dimension['plan-L01.svg'].replace(/(data-role="dimension-text"[^>]*>)([0-9.]+)/,(all,prefix,value)=>prefix+(Number(value)+1));
  assert.notEqual(dimension['plan-L01.svg'],original['plan-L01.svg']);
  let result=checkDrawings(p,dimension);assert.notEqual(result.status,0);assert.match(result.stderr,/measured dimension/);
  const paper={...original};paper['plan-L01.svg']=paper['plan-L01.svg'].replace('width="420mm"','width="400mm"');
  result=checkDrawings(p,paper);assert.notEqual(result.status,0);assert.match(result.stderr,/physical paper/);
  const book={...original};book['drawing-book.html']=book['drawing-book.html'].replace(/<svg\b[\s\S]*?<\/svg>/,'');
  result=checkDrawings(p,book);assert.notEqual(result.status,0);
});

test('project import/save use one explicit UTF-8 byte limit and never emit an unreopenable JSON',()=>{
  assert.equal(BUILDING_PROJECT_MAX_BYTES,32*1024*1024);
  const p=createBuildingProject();p.designRuns=[{notes:Array(800).fill('x'.repeat(30000))}];
  const saved=serializeBuildingProject(p);assert.ok(Buffer.byteLength(saved)>20_000_000);assert.ok(Buffer.byteLength(saved)<BUILDING_PROJECT_MAX_BYTES);
  const restored=parseBuildingProject(saved);assert.equal(restored.designRuns[0].notes.length,800);
  const over=createBuildingProject(),notes=Array(600).fill('汉'.repeat(20000));over.designRuns=[{notes}];
  assert.throws(()=>serializeBuildingProject(over),/32 MiB/);assert.equal(over.designRuns[0].notes,notes);assert.equal(notes.length,600);
  assert.throws(()=>parseBuildingProject(' '.repeat(BUILDING_PROJECT_MAX_BYTES+1)),/32 MiB/);
});
