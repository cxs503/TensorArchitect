import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {spawnSync} from 'node:child_process';
import {createAuthoringDemoProject,applyAuthoringCommands,addAuthoringStairCore,authoringQuantities} from '../dist/core/bim-authoring-commands.js';
import {deriveAuthoringObjects,authoringWallFrame,authoringOpeningDimensions} from '../dist/core/bim-authoring.js';
import {normalizeBuildingProject,applyBuildingCommands,saveBuildingVersion,restoreBuildingVersion,analyzeBuildingProject} from '../dist/core/building-project.js';
import {listBimObjects,bimQuantities,applyBimCommands,compareBimProjects,createBimIssueFromClash} from '../dist/core/bim-model.js';
import {exportBIMIFC,importBIMIFC,buildingIFCRegistry} from '../dist/core/bim-exchange.js';
import {createBimDrawingView,createBimDrawingSet,exportBimDrawingDXF} from '../dist/core/bim-drawings.js';
import {deriveStairGeometry} from '../dist/core/building-stairs.js';
const close=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`),date='2026-12-06T00:00:00Z';

test('free-plan fixture has actual angled hosted walls, frame/panel solids, courtyard clear spaces and typed slabs',()=>{
  const p=createAuthoringDemoProject(),objects=listBimObjects(p),q=bimQuantities(p);assert.equal(objects.length,48);assert.equal(p.bim.authoring.walls.length,27);assert.equal(q.materialLayers.length,115);assert.ok(objects.every(o=>o.faces.length&&o.bounds));assert.ok(objects.filter(o=>o.category==='space').every(o=>!o.parts.length));assert.ok(objects.find(o=>o.id==='A0-W1').frame.ux!==0);assert.equal(objects.find(o=>o.id==='A0-O1').parts.length,5);
  const a=analyzeBuildingProject(p);assert.equal(a.summary.spaceCount,3);close(a.summary.netSpaceArea,q.totals.spaceArea);assert.ok(a.checks.filter(c=>c.code==='building-enclosure').every(c=>c.status==='pass'));assert.ok(a.checks.some(c=>c.code==='core-missing'&&c.status==='fail'));
});

test('grid edits rebuild attached nodes, host openings, clear-space offset boundaries and slab vertices atomically',()=>{
  const p=createAuthoringDemoProject(),before=structuredClone(p),out=applyAuthoringCommands(p,[{op:'update',collection:'grids',id:'AG-X2',changes:{position:22}}]);assert.deepEqual(p,before);assert.equal(out.bim.authoring.nodes.find(n=>n.id==='AN-1').x,22);assert.notDeepEqual(out.bim.authoring.rooms[0].profile,p.bim.authoring.rooms[0].profile);assert.equal(out.bim.authoring.slabs[0].profile[1][0],22);assert.ok(compareBimProjects(p,out).modified.some(o=>o.id==='A0-D0'));assert.equal(out.revision,p.revision+1);
});

test('construction thickness and door/window types drive all instances and weighted material quantities',()=>{
  const p=createAuthoringDemoProject(),layers=structuredClone(p.bim.types.find(t=>t.id==='AT-WALL').construction.layers);layers[2].thickness=.1;const out=applyBimCommands(p,[{op:'update',collection:'types',id:'AT-WALL',changes:{construction:{layers}}}]);const wall=listBimObjects(out).find(o=>o.id==='A0-W1');close(wall.dimensions.thickness,.33);assert.notDeepEqual(out.bim.authoring.rooms[0].holes,p.bim.authoring.rooms[0].holes);const q=bimQuantities(out),row=q.rows.find(r=>r.id===wall.id),material=q.materialLayers.filter(r=>r.objectId===wall.id);close(row.netVolume,material.reduce((s,r)=>s+r.netVolume,0));close(row.mass,material.reduce((s,r)=>s+r.mass,0));
  const type=out.bim.types.find(t=>t.id==='AT-WINDOW'),changed=applyBimCommands(out,[{op:'update',collection:'types',id:type.id,changes:{parameters:{...type.parameters,width:2}}}]);assert.equal(listBimObjects(changed).filter(o=>o.category==='window'&&o.dimensions.width===2).length,12);
});

test('layer quantities keep unknown material coefficients distinct from zero and retain known partial totals',()=>{
  const p=createAuthoringDemoProject(),q=applyBimCommands(p,[{op:'update',collection:'materials',id:'AM-INSULATION',changes:{unitCost:null,density:null}}]),report=bimQuantities(q),wall=report.rows.find(r=>r.id==='A0-W0');assert.equal(wall.mass,null);assert.equal(wall.cost,null);assert.ok(wall.knownMass>0&&wall.knownCost>0);assert.ok(report.totals.knownCost>=wall.knownCost);assert.equal(report.materialLayers.find(r=>r.materialId==='AM-INSULATION').mass,null);
});

test('level edits update level-attached walls/slabs and cascade upper storeys without hiding stale edits',()=>{
  const p=createAuthoringDemoProject(),out=applyAuthoringCommands(p,[{op:'setLevel',id:p.levels[0].id,changes:{height:4},cascade:true}],{expectedRevision:p.revision});close(out.levels[1].elevation,p.levels[1].elevation+.4);close(listBimObjects(out).find(o=>o.id==='A0-W0').dimensions.height,3.78);assert.throws(()=>applyAuthoringCommands(out,[{op:'setLevel',id:p.levels[0].id,changes:{height:4.1}}],{expectedRevision:p.revision}),/过期/);
});

test('invalid wall rings, crossing polygons, hosts, constraints and destructive reference edits fail without partial mutation',()=>{
  const p=createAuthoringDemoProject(),before=structuredClone(p);assert.throws(()=>applyAuthoringCommands(p,[{op:'remove',collection:'nodes',id:'AN-0'}]),/引用/);assert.throws(()=>applyAuthoringCommands(p,[{op:'update',collection:'openings',id:'A0-O1',changes:{width:80}}]),/范围/);assert.throws(()=>applyAuthoringCommands(p,[{op:'update',collection:'rooms',id:'A0-R',changes:{boundary:[{wallId:'A0-W0',reverse:true},{wallId:'A0-W1',reverse:false},{wallId:'A0-W2',reverse:false}]}}]),/相连/);
  const f=authoringWallFrame(p.bim.authoring.walls[0],p.bim.authoring),locked=applyAuthoringCommands(p,[{op:'add',collection:'constraints',value:{id:'CON-L',name:'固定长度',kind:'length',wallIds:['A0-W0'],value:f.length,tolerance:1e-6}}]);assert.throws(()=>applyAuthoringCommands(locked,[{op:'update',collection:'grids',id:'AG-X2',changes:{position:22}}]),/约束失败/);assert.deepEqual(p,before);
});

test('object locks protect indirect grid, material and level changes through every editor command family',()=>{
  const p=createAuthoringDemoProject(),locked=applyAuthoringCommands(p,[{op:'update',collection:'walls',id:'A0-W0',changes:{locked:true}}],{allowUnlock:true});assert.throws(()=>applyAuthoringCommands(locked,[{op:'update',collection:'grids',id:'AG-X2',changes:{position:22}}]),/锁定/);assert.throws(()=>applyAuthoringCommands(locked,[{op:'setLevel',id:p.levels[0].id,changes:{height:4}}]),/锁定/);assert.throws(()=>applyBimCommands(locked,[{op:'update',collection:'materials',id:'AM-INSULATION',changes:{density:50}}]),/锁定/);assert.throws(()=>applyBuildingCommands(locked,[{op:'update',collection:'buildings',id:p.buildings[0].id,changes:{x:p.buildings[0].x+1}}]),/锁定/);
});

test('versions, IFC native roundtrip, GUIDs and issue references preserve the authored semantic identity',()=>{
  const p=createAuthoringDemoProject(),saved=saveBuildingVersion(p,'自由平面初版'),changed=applyAuthoringCommands(saved,[{op:'update',collection:'grids',id:'AG-X2',changes:{position:22}}]),restored=restoreBuildingVersion(changed,saved.versions[0].id);assert.deepEqual(restored.bim.authoring,p.bim.authoring);const imported=importBIMIFC(exportBIMIFC(p,{createdAt:date}));assert.equal(imported.validation.status,'passed');assert.deepEqual(imported.project,p);const a=buildingIFCRegistry(p),b=new Map(buildingIFCRegistry(changed).map(o=>[o.objectId,o.ifcGuid]));for(const e of a)assert.equal(b.get(e.objectId),e.ifcGuid);const issue=createBimIssueFromClash(p,{aId:'A0-W0',bId:'A0-S',kind:'hard',point:[0,0,0]});assert.equal(issue.bim.issues.length,1);
});

test('drawings carry rebuilt wall/opening dimensions, grids, true cut hatches, layered boundaries and printable A3 book',()=>{
  const p=createAuthoringDemoProject(),a=createBimDrawingView(p),changed=applyAuthoringCommands(p,[{op:'update',collection:'grids',id:'AG-X2',changes:{position:22}}]),b=createBimDrawingView(changed);const measure=v=>v.primitives.find(e=>e.objectId==='A0-W0'&&e.role==='dimension-value');close(measure(a).measurementMetres,20);close(measure(b).measurementMetres,21);for(const e of a.primitives.filter(e=>e.role==='dimension-value')){assert.equal(e.text,String(Math.round(e.measurementMetres*1000)));assert.ok(e.rotation>-90&&e.rotation<=90);}for(const role of ['hatch','construction-layer','grid','space-label'])assert.ok(a.primitives.some(e=>e.role===role));const set=createBimDrawingSet(p);assert.match(set.html,/@page\{size:A3 landscape/);assert.match(set.html,/window.print/);assert.match(exportBimDrawingDXF(p),/measurementMetres=20/);
});

test('independent GEOS and native OCC verify changed slanted walls, voids, clear-space offsets, layer quantities and IFC',{timeout:120000},()=>{
  const p=createAuthoringDemoProject(),grid=applyAuthoringCommands(p,[{op:'update',collection:'grids',id:'AG-X2',changes:{position:22}}]),layers=structuredClone(p.bim.types[0].construction.layers);layers[2].thickness=.1;const composite=applyBimCommands(p,[{op:'update',collection:'types',id:'AT-WALL',changes:{construction:{layers}}}]),level=applyAuthoringCommands(p,[{op:'setLevel',id:p.levels[0].id,changes:{height:4},cascade:true}]),directory=fs.mkdtempSync(path.join(os.tmpdir(),'ta-authoring-'));
  try{const cases=[p,grid,composite,level].map((project,i)=>{const filename='case-'+i+'.ifc';fs.writeFileSync(path.join(directory,filename),exportBIMIFC(project,{createdAt:date}));return {name:['base','grid-change','compound-change','level-change'][i],project,ifc:filename,registry:buildingIFCRegistry(project),objects:listBimObjects(project).map(o=>({id:o.id,category:o.category,quantities:o.quantities}))};});fs.writeFileSync(path.join(directory,'cases.json'),JSON.stringify(cases));const result=spawnSync('python',['scripts/validate-bim-authoring.py',directory],{cwd:path.resolve(import.meta.dirname,'..'),encoding:'utf8',maxBuffer:4*1024*1024});assert.equal(result.status,0,result.stderr||result.stdout);const report=JSON.parse(result.stdout);assert.equal(report.objectChecks,192);assert.equal(report.cases,4);}
  finally{fs.rmSync(directory,{recursive:true,force:true});}
});


test('real stair core uses explicit polygon slab replacements and updates actual holes and walls after storey changes',()=>{
  const p=addAuthoringStairCore(createAuthoringDemoProject()),stairs=deriveStairGeometry(p);assert.equal(stairs.summary.modeledConnections,2);assert.equal(stairs.summary.flightCount,4);assert.equal(stairs.summary.landingCount,2);assert.equal(stairs.summary.geometryComplete,true);assert.deepEqual(stairs.openings.map(o=>o.slabId),['A0-S','A1-S']);assert.ok(stairs.openings.every(o=>Math.abs(o.thickness-.22)<1e-9));const objects=listBimObjects(p);assert.ok(!objects.some(o=>o.id==='slab-L01'));close(objects.find(o=>o.id==='A0-S').quantities.area,346.5);close(p.walls[0].height,3.38);
  const changed=applyAuthoringCommands(p,[{op:'setLevel',id:'L01',changes:{height:4},cascade:true}]);close(changed.walls[0].height,3.78);const next=deriveStairGeometry(changed);assert.equal(next.summary.modeledConnections,2);assert.ok(next.openings[0].depth>stairs.openings[0].depth);assert.ok(listBimObjects(changed).find(o=>o.id==='A0-S').quantities.area<346.5);
  assert.throws(()=>addAuthoringStairCore(createAuthoringDemoProject(),{x:24,y:3}),/孔洞|轮廓|边界/);const broken=structuredClone(p);broken.bim.authoring.slabs[0].replacesDerivedId=null;assert.throws(()=>normalizeBuildingProject(broken),/宿主/);
  const subset=authoringQuantities(p);assert.equal(subset.totals.count,48);assert.equal(subset.rows.length,48);close(subset.totals.netVolume,subset.rows.filter(o=>o.physical).reduce((s,o)=>s+o.netVolume,0));
  const topPlan=createBimDrawingView(p,{levelId:'L03'}),arriving=stairs.stairs.find(s=>s.toLevelId==='L03');for(const id of [...arriving.flights.map(f=>f.id),...arriving.landings.map(l=>l.id),arriving.opening.slabId])assert.ok(topPlan.primitives.some(e=>e.objectId===id&&e.type==='line'),'Top-floor plan retains incoming stair / actual floor hole '+id);assert.ok(!topPlan.objects.includes(stairs.stairs[0].flights[0].id),'Top-floor plan does not include unrelated flights two floors below');
});

test('native OCC measures stair slabs and verifies hosted IFC void/flight relations after polygon replacement',{timeout:120000},()=>{
  const p=addAuthoringStairCore(createAuthoringDemoProject()),directory=fs.mkdtempSync(path.join(os.tmpdir(),'ta-auth-stairs-'));
  try{const ifc=path.join(directory,'model.ifc');fs.writeFileSync(ifc,exportBIMIFC(p,{createdAt:date}));const registry=buildingIFCRegistry(p),objects=listBimObjects(p).map(o=>({id:o.id,volume:o.quantities.netVolume,assembly:!!o.assembly,guid:registry.find(r=>r.objectId===o.id)?.ifcGuid}));const program=`import sys,json,ifcopenshell,ifcopenshell.geom,ifcopenshell.util.shape,ifcopenshell.validate
m=ifcopenshell.open(sys.argv[1]);data=json.load(sys.stdin);logger=ifcopenshell.validate.json_logger();ifcopenshell.validate.validate(m,logger,express_rules=True);assert not logger.statements,logger.statements[:2]
s=ifcopenshell.geom.settings();s.set('use-world-coords',True);checked=0
for o in data:
 e=m.by_guid(o['guid'])
 if o['assembly']:assert e.Representation is None;continue
 g=ifcopenshell.geom.create_shape(s,e).geometry;v=ifcopenshell.util.shape.get_volume(g);assert abs(v-o['volume'])<max(1e-6,v*1e-7),(o['id'],v,o['volume']);checked+=1
hosts=[r.RelatingBuildingElement.Tag for r in m.by_type('IfcRelVoidsElement') if r.RelatingBuildingElement.is_a('IfcSlab')];assert sorted(hosts)==['A0-S','A1-S'],hosts
assert len(m.by_type('IfcStairFlight'))==4
print(json.dumps({'checked':checked,'slabHosts':hosts,'schemaErrors':0}))`;
    const result=spawnSync('python',['-c',program,ifc],{input:JSON.stringify(objects),encoding:'utf8',maxBuffer:4*1024*1024});assert.equal(result.status,0,result.stderr||result.stdout);const report=JSON.parse(result.stdout);assert.equal(report.checked,objects.filter(o=>!o.assembly).length);assert.deepEqual(importBIMIFC(fs.readFileSync(ifc,'utf8')).project,p);
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
