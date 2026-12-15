import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createBimProject,createBimDemoProject,applyBimCommands,listBimObjects} from '../dist/core/bim-model.js';
import {createBimDrawingView,createBimDrawingSet,exportBimDrawingSVG,exportBimDrawingDXF} from '../dist/core/bim-drawings.js';

const near=(a,b,tol=1e-7)=>assert.ok(Math.abs(a-b)<tol,`${a} != ${b}`);
const has=(view,id,role)=>view.primitives.some(e=>e.objectId===id&&(!role||e.role===role));
const add=(p,geometry,extra={})=>applyBimCommands(p,[{op:'add',collection:'elements',value:{id:'TEST',name:'图纸校验构件',category:'equipment',levelId:p.levels[0].id,geometry,...extra}}]);

test('full BIM drawings include native architecture, structure and MEP with actual cut/overhead geometry',()=>{
  const p=createBimDemoProject(),before=structuredClone(p),view=createBimDrawingView(p,{kind:'plan',levelId:p.levels[0].id});
  for(const category of ['wall','door','window','column','beam','pipe','duct','cabletray','equipment','foundation','furniture'])assert.ok(view.primitives.some(e=>e.category===category),category+' is drawn from the same model');
  const column=p.bim.elements.find(e=>e.category==='column'),beam=p.bim.elements.find(e=>e.category==='beam'),duct=p.bim.elements.find(e=>e.category==='duct');
  assert.ok(has(view,column.id,'cut'));assert.ok(has(view,beam.id,'overhead'));assert.ok(has(view,duct.id,'overhead'));
  assert.ok(view.primitives.some(e=>e.role==='space-label'&&e.text.includes('m²')));assert.deepEqual(p,before);
  const svg=exportBimDrawingSVG(p);assert.match(svg,/<svg[^>]*width="420mm" height="297mm" viewBox="0 0 420 297"/);assert.match(svg,/data-layer="TA_DUCT"/);assert.match(svg,/data-role="cut"/);assert.match(svg,/未进行隐藏线消除/);assert.match(svg,/data-scale="100"/);assert.doesNotMatch(svg,/NaN|Infinity/);
});

test('BIM plan cuts retain actual concave/void contours and cross-storey risers',()=>{
  let p=createBimProject();const level=p.levels[0],building=p.buildings[0];
  p=add(p,{kind:'extrusion',profile:[[2,2],[6,2],[6,6],[2,6]],holes:[[[3,3],[5,3],[5,5],[3,5]]],z:0,height:2});
  const view=createBimDrawingView(p,{kind:'plan',levelId:level.id,cutHeight:1}),cuts=view.primitives.filter(e=>e.objectId==='TEST'&&e.role==='cut');assert.equal(cuts.length,8);
  near(cuts.reduce((s,e)=>s+Math.hypot(e.points[1][0]-e.points[0][0],e.points[1][1]-e.points[0][1]),0),24);
  assert.ok(cuts.some(e=>e.points.every(pt=>Math.abs(pt[0]-(building.x+3))<1e-7)),'inner edge remains a real hole');
  const high=createBimDrawingView(p,{kind:'plan',cutHeight:3});assert.ok(!has(high,'TEST','cut'));assert.ok(has(high,'TEST','projection'));
  const demo=createBimDemoProject(),riser=demo.bim.elements.find(e=>e.name==='给水立管'),upper=createBimDrawingView(demo,{kind:'plan',levelId:demo.levels[1].id});assert.ok(has(upper,riser.id,'cut'),'riser on first level still cuts the second-level plan');
});

test('BIM section and elevation use declared world coordinates and section direction',()=>{
  let p=createBimProject();const b=p.buildings[0];p=add(p,{kind:'box',x:4,y:5,z:1,width:2,depth:3,height:2});
  const section=createBimDrawingView(p,{kind:'section',axis:'x',position:b.x+5});const cuts=section.primitives.filter(e=>e.objectId==='TEST'&&e.role==='cut');assert.equal(cuts.length,4);
  const points=cuts.flatMap(e=>e.points);near(Math.min(...points.map(p=>p[0])),b.y+5);near(Math.max(...points.map(p=>p[0])),b.y+8);near(Math.min(...points.map(p=>p[1])),1);near(Math.max(...points.map(p=>p[1])),3);
  assert.match(section.subtitle,/世界剖切平面 x=/);assert.match(section.subtitle,/−X/);
  const removed=createBimDrawingView(p,{kind:'section',axis:'x',position:b.x+3});assert.ok(!has(removed,'TEST'),'east-side front geometry is removed by the declared cutaway');
  const elevation=createBimDrawingView(p,{kind:'elevation',axis:'y'});assert.ok(has(elevation,'TEST','projection'));assert.ok(!elevation.primitives.some(p=>p.role==='cut'));assert.match(elevation.subtitle,/未进行隐藏线消除/);
  assert.throws(()=>createBimDrawingView(p,{kind:'section',axis:'y',position:9999}),/没有可出图/);
});

test('BIM negative relative plan cut exports the actual underground foundation section',()=>{
  const p=createBimDemoProject(),foundation=p.bim.elements.find(e=>e.category==='foundation'),view=createBimDrawingView(p,{kind:'plan',levelId:foundation.levelId,cutHeight:-.35});
  assert.equal(view.view.position,-.35);const cuts=view.primitives.filter(e=>e.objectId===foundation.id&&e.role==='cut');assert.equal(cuts.length,4);
  near(cuts.reduce((s,e)=>s+Math.hypot(e.points[1][0]-e.points[0][0],e.points[1][1]-e.points[0][1]),0),6.4);
  assert.match(exportBimDrawingSVG(p,{kind:'plan',cutHeight:-.35}),/data-cut-position="-0.35"/);assert.match(exportBimDrawingDXF(p,{kind:'plan',cutHeight:-.35}),/TA_FOUNDATION/);
});

test('BIM A3 layout changes scale explicitly and never clips the geometry extents',()=>{
  let p=createBimProject();p=add(p,{kind:'box',x:-300,y:-50,z:0,width:600,depth:100,height:20});
  const view=createBimDrawingView(p,{kind:'plan',scale:100}),layout=view.layout;assert.ok(layout.scale>100);assert.equal(layout.scaleAdjusted,true);assert.ok(layout.drawingSize[0]<=362+1e-6);assert.ok(layout.drawingSize[1]<=187+1e-6);
  for(const e of view.primitives.filter(e=>e.type==='line'))for(const [x,y] of e.points){const sx=layout.origin[0]+(x-view.bounds.min[0])*layout.factor,sy=layout.origin[1]+(view.bounds.max[1]-y)*layout.factor;assert.ok(sx>=25-1e-6&&sx<=387+1e-6);assert.ok(sy>=43-1e-6&&sy<=230+1e-6);}
  const svg=exportBimDrawingSVG(p,{kind:'plan',scale:100});assert.match(svg,/按图幅调整/);assert.match(svg,new RegExp('data-scale="'+layout.scale+'"'));assert.match(exportBimDrawingDXF(p),/600000 mm/);
});

test('BIM SVG escapes imported text and DXF options and XDATA retain native IDs safely',()=>{
  const p=createBimProject({name:'图纸 <script>alert(1)</script> & "test"'}),svg=exportBimDrawingSVG(p);assert.doesNotMatch(svg,/<script>/);assert.match(svg,/&lt;script&gt;/);assert.match(svg,/&amp;/);
  for(const options of [{kind:'camera'},{axis:'z'},{levelId:'missing'},{scale:0},{position:Infinity},{kind:'plan',cutHeight:-1001},{unknown:true}])assert.throws(()=>createBimDrawingView(p,options));
  const dxf=exportBimDrawingDXF(p);assert.match(dxf,/\$INSUNITS\n70\n4\n/);assert.match(dxf,/1001\nTA_BIM\n/);assert.match(dxf,/objectId=/);assert.match(dxf,/projection=wireframe-no-hidden-line-removal/);
});

test('BIM drawing set has complete view index and collision-free portable filenames',()=>{
  const p=createBimDemoProject(),set=createBimDrawingSet(p);assert.equal(set.sheets.length,p.levels.length+p.buildings.length*4);assert.equal(set.files.length,set.sheets.length*2+2);assert.ok(set.files.some(f=>f.name==='BIM-drawing-book.html'&&f.content.includes('window.print()')));assert.equal(set.index.units,'mm');
  assert.equal(new Set(set.files.map(f=>f.name)).size,set.files.length);assert.ok(set.files.every(f=>/^[A-Za-z0-9_.-]+$/.test(f.name)&&f.name.length<255));
  const ids=new Set(listBimObjects(p).map(o=>o.id));for(const sheet of set.sheets){assert.ok(set.files.some(f=>f.name===sheet.svg));assert.ok(set.files.some(f=>f.name===sheet.dxf));assert.ok(sheet.objectIds.every(id=>ids.has(id)));}
  const special=createBimProject();const old=special.levels[0].id;special.levels[0].id='L:A';for(const collection of ['walls','spaces'])for(const item of special[collection])if(item.levelId===old)item.levelId='L:A';special.levels[1].id='L_A';for(const collection of ['walls','spaces'])for(const item of special[collection])if(item.levelId==='L02')item.levelId='L_A';const named=createBimDrawingSet(special);assert.equal(new Set(named.files.map(f=>f.name)).size,named.files.length);
});

test('BIM DXF is independently parsed/audited with ezdxf and geometry/XDATA are exact millimetres',()=>{
  const p=createBimDemoProject(),options={kind:'section',axis:'x',position:p.buildings[0].x+8.5},view=createBimDrawingView(p,options),dxf=exportBimDrawingDXF(p,options),svg=exportBimDrawingSVG(p,options),line=view.primitives.find(e=>e.type==='line'&&e.role==='cut'&&e.category==='duct');assert.ok(line);
  const program=`import io,json,sys,xml.etree.ElementTree as ET\nimport ezdxf\nd=json.load(sys.stdin);doc=ezdxf.read(io.StringIO(d['dxf']));audit=doc.audit();assert not audit.errors and not audit.fixes;assert doc.header['$INSUNITS']==4\nroot=ET.fromstring(d['svg']);assert root.attrib['width']=='420mm' and root.attrib['height']=='297mm'\nlinked=list(doc.modelspace());assert all(e.has_xdata('TA_BIM') for e in linked)\nmatch=[]\nfor e in linked:\n data=dict(str(t.value).split('=',1) for t in e.get_xdata('TA_BIM') if t.code==1000)\n if e.dxftype()=='LINE' and data.get('objectId')==d['line']['objectId'] and data.get('role')=='cut':\n  a=list(e.dxf.start)[:2];b=list(e.dxf.end)[:2];expected=d['line']['points'];\n  if all(abs(a[i]-expected[0][i]*1000)<1e-4 and abs(b[i]-expected[1][i]*1000)<1e-4 for i in [0,1]):match.append(e)\nassert match,'No exact native-ID linked millimetre cut line'\nprint(json.dumps({'entities':len(linked),'errors':len(audit.errors),'fixes':len(audit.fixes),'exactLines':len(match)}))\n`;
  const run=spawnSync(process.env.PYTHON||'python',['-c',program],{input:JSON.stringify({dxf,svg,line}),encoding:'utf8',maxBuffer:4*1024*1024});assert.equal(run.status,0,run.stderr);const report=JSON.parse(run.stdout);assert.ok(report.entities>300);assert.ok(report.exactLines>0);
});

test('selected authored space plan preserves separate outer and hole boundaries with an area label',async()=>{
  const {applyAuthoringCommands}=await import('../dist/core/bim-authoring-commands.js');
  const {exportBIMIFC}=await import('../dist/core/bim-exchange.js');
  const p=createBimProject(),level=p.levels[0],building=p.buildings[0];
  const room={id:'SPACE-HOLE',name:'Measured room',levelId:level.id,profile:[[0,0],[6,0],[6,4],[0,4]],holes:[[[1,1],[2,1],[2,2],[1,2]]]};
  const edited=applyAuthoringCommands(p,[{op:'add',collection:'rooms',value:room}]);
  const view=createBimDrawingView(edited,{kind:'plan',objectIds:[room.id],levelId:level.id});
  const lines=view.primitives.filter(e=>e.role==='space-boundary');
  assert.equal(lines.length,8);
  assert.ok(lines.every(e=>e.objectId===room.id));
  assert.deepEqual([...new Set(lines.flatMap(e=>e.points.map(q=>q[0]-building.x)))].sort((a,b)=>a-b),[0,1,2,6]);
  assert.match(view.primitives.find(e=>e.role==='space-label').text,/23 m²/);
  assert.match(exportBIMIFC(edited),/Authored polygon space boundary/);
});

test('room sheets keep full names, disambiguate identical labels and regenerate linked net rings',async()=>{
  const {applyAuthoringCommands}=await import('../dist/core/bim-authoring-commands.js');
  const p=createBimProject({floorCount:2}), building=p.buildings[0];
  assert.equal(createBimDrawingSet(p).sheets.filter(s=>s.roomRegister).length,0);
  const name='实验室公共活动区与休息区及附属储藏间（东侧）<A&B>室内装修范围待复核';
  const add=p.levels.map((level,i)=>({op:'add',collection:'rooms',value:{
    id:'ROOM-'+i,name,levelId:level.id,profile:[[0,0],[6,0],[6,4],[0,4]],
    holes:[[[2,1],[4,1],[4,3],[2,3]]]
  }}));
  const original=applyAuthoringCommands(p,add), packet=createBimDrawingSet(original);
  const sheets=packet.sheets.filter(s=>s.roomRegister);
  assert.equal(sheets.length,2);
  const [sheet,second]=sheets;
  assert.deepEqual(second.objectIds,['ROOM-1']);
  assert.deepEqual(sheet.objectIds,['ROOM-0']);
  const reg=sheet.roomRegister, [row]=reg.rows;
  assert.equal(row.areaM2,20);
  assert.equal(row.holes,1);
  assert.equal(row.name,name);
  assert.equal(reg.quantityEligible,false);
  assert.equal(reg.engineeringApproved,false);
  assert.equal(reg.readyForConstruction,false);
  const [x,y]=row.anchorM.map((v,i)=>v-[building.x,building.y][i]);
  assert.ok(x>0&&x<6&&y>0&&y<4&&!(x>=2&&x<=4&&y>=1&&y<=3));
  assert.ok(packet.html.includes('data-kind="room-plan"'));
  assert.ok(!packet.html.includes('<A&B>'));
  const get=file=>packet.files.find(f=>f.name===file).content;
  const check=String.raw`
import sys,io,json,ezdxf,xml.etree.ElementTree as ET
data=json.load(sys.stdin)
root=ET.fromstring(data['svg'])
assert root.attrib['width']=='420mm' and root.attrib['height']=='297mm'
assert ''.join(e.text for e in root.iter() if e.get('data-role')=='room-name')==data['name']
doc=ezdxf.read(io.StringIO(data['dxf']))
audit=doc.audit()
assert not audit.fixes and not audit.errors and doc.header['$INSUNITS']==4
def meta(e):
 return dict(str(t.value).split('=',1) for t in e.get_xdata('TA_BIM') if t.code==1000)
items=list(doc.modelspace())
assert all(meta(e)['projectKey']==data['key'] and meta(e)['projectRevision']==str(data['rev']) for e in items)
for i,role in enumerate(['room-outline','room-hole']):
 lines=[e for e in items if meta(e)['role']==role]
 assert len(lines)==4 and all(meta(e)['ringIndex']==str(i) and meta(e)['objectId']=='ROOM-0' for e in lines)
 assert min(e.dxf.start.x for e in lines)==(data['b']['x']+2*i)*1000
 assert min(e.dxf.start.y for e in lines)==(data['b']['y']+i)*1000
labels=[e for e in items if meta(e)['role']=='room-name']
assert ''.join(e.dxf.text for e in labels)==data['name']
labels[0].dxf.text='AFTER EDIT'
out=io.StringIO()
doc.write(out)
assert any(e.dxf.text=='AFTER EDIT' and meta(e)['objectId']=='ROOM-0' for e in ezdxf.read(io.StringIO(out.getvalue())).modelspace().query('TEXT'))
`;
  const run=spawnSync(process.env.PYTHON||'python',['-c',check],{encoding:'utf8',
    input:JSON.stringify({dxf:get(sheet.dxf),svg:get(sheet.svg),key:reg.projectKey,rev:original.revision,b:building,name})});
  assert.equal(run.status,0,run.stderr);
  const next=applyAuthoringCommands(original,[{op:'update',collection:'rooms',id:'ROOM-0',
    changes:{profile:[[0,0],[7,0],[7,4],[0,4]]}}]);
  const changed=createBimDrawingSet(next).sheets.find(s=>s.id===sheet.id).roomRegister;
  assert.notEqual(reg.projectKey,changed.projectKey);
  assert.equal(changed.revision,reg.revision+1);
  assert.equal(changed.rows[0].areaM2,24);
  assert.equal(row.areaM2,20);
});

test('room pagination links each space exactly once and keeps labels apart for small adjacent rooms',async()=>{
  const {applyAuthoringCommands}=await import('../dist/core/bim-authoring-commands.js');
  const p=createBimProject({floorCount:1});
  const edits=Array.from({length:27},(_,i)=>{
    const x=(i%9)*0.4,y=Math.floor(i/9)*0.4;
    return {op:'add',collection:'rooms',value:{id:'S'+String(i).padStart(2,'0'),name:'小空间',
      levelId:p.levels[0].id,profile:[[x,y],[x+0.3,y],[x+0.3,y+0.3],[x,y+0.3]]}};
  });
  const packet=createBimDrawingSet(applyAuthoringCommands(p,[...edits].reverse()));
  const pages=packet.sheets.filter(s=>s.roomRegister);
  assert.deepEqual(pages.map(p=>p.roomRegister.rows.length),[26,1]);
  assert.deepEqual(pages.flatMap(p=>p.objectIds),edits.map(e=>e.value.id));
  assert.equal(pages[1].roomRegister.rows[0].number,27);
  const svg=packet.files.find(f=>f.name===pages[0].svg).content;
  const keys=[...svg.matchAll(/data-role="room-key"[^>]* x="([^"]+)" y="([^"]+)"/g)].map(m=>[+m[1],+m[2]]);
  assert.equal(keys.length,26);
  assert.ok(keys.every(([x,y],i)=>x>=18&&x<=247&&y>=48&&y<=251&&
    keys.slice(0,i).every(([u,v])=>Math.abs(u-x)>7.99||Math.abs(v-y)>4.49)));
  assert.match(svg,/data-role="label-leader"/);
  // Two shallow, physically distinct service spaces at 1:200. Both labels
  // already have sufficient clearance to stay at their own interior anchor.
  const pair=applyAuthoringCommands(p,[0,0.96].map((y,i)=>({
    op:'add',collection:'rooms',value:{id:'BAY-'+i,name:'管井',levelId:p.levels[0].id,
      profile:[[1,y],[4,y],[4,y+0.62],[1,y+0.62]]}
  })));
  const linked=createBimDrawingSet(pair,{scale:200});
  const sheet=linked.sheets.find(s=>s.roomRegister);
  const plan=linked.files.find(f=>f.name===sheet.svg).content;
  assert.equal((plan.match(/data-role="room-key"/g)??[]).length,2);
  assert.doesNotMatch(plan,/data-role="label-leader"/);
});
