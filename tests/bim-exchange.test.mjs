import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createBuildingProject,normalizeBuildingProject} from '../dist/core/building-project.js';
import {createBimProject,applyBimCommands} from '../dist/core/bim-model.js';
import {exportBuildingIFC,exportBuildingOBJ,createBuildingDelivery,buildingIFCGuid} from '../dist/core/building-io.js';
import {exportBIMIFC,importBIMIFC,exportBIMBCF,importBIMBCF,prepareBIMBCFImport,buildingIFCRegistry,createBCFArchive,readBCFArchive,createBimDelivery} from '../dist/core/bim-exchange.js';

const root=path.resolve(import.meta.dirname,'..'),date='2026-12-06T00:00:00.000Z',options={createdAt:date},decoder=new TextDecoder();
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function fixture(){
  const p=createBimProject({id:'BIM-EXCHANGE-TEST',name:"交换 · O'Brien <厂房>",floorCount:1,width:32,depth:24});p.buildings[0].x=17;p.buildings[0].y=23;p.levels[0].elevation=2.5;
  p.bim.materials=[{id:'MAT-STEEL',name:'钢材 · 测试输入',color:'#102030',density:7850,unitCost:null,carbonFactor:1.2,description:'仅供几何交换测试'},{id:'MAT-UNKNOWN',name:'未知系数材料',color:'#aabbcc',density:null,unitCost:null,carbonFactor:null,description:''}];
  p.bim.types=[{id:'TYPE-BEAM',name:'标准梁',category:'beam',materialId:'MAT-STEEL',description:'类型属性可被实例覆盖',classification:{system:'User fixture classification',code:'B-01',name:'试验梁'},properties:[{set:'Pset_BeamCommon',name:'LoadBearing',type:'boolean',value:true,unit:''},{set:'TA_Test',name:'NominalLength',type:'number',value:3.2,unit:'m'}]},{id:'TYPE-PIPE',name:'圆管',category:'pipe',materialId:'MAT-STEEL',description:'空心截面',classification:null,properties:[]}];
  p.bim.systems=[{id:'SYS-WATER',name:'给水系统',discipline:'plumbing',description:'物理拓扑分组；无水力计算'}];
  const levelId=p.levels[0].id;
  const add=(id,category,geometry,extra={})=>p.bim.elements.push({id,name:'构件 '+id,category,levelId,typeId:null,materialId:'MAT-STEEL',systemId:null,phase:'new',locked:false,description:'本机 IFC 受控交换样例',classification:null,properties:[],geometry,...extra});
  add('COLUMN-R','column',{kind:'box',x:1,y:2,z:0,width:.4,depth:.6,height:3,rotation:27});
  add('BEAM-SLOPED','beam',{kind:'segment',start:[1,1,2],end:[6,3,4],section:'rectangle',width:.3,height:.5,wallThickness:0},{typeId:'TYPE-BEAM',materialId:null,properties:[{set:'Pset_BeamCommon',name:'LoadBearing',type:'boolean',value:false,unit:''},{set:'TA_Test',name:'Comment',type:'text',value:'A < B & 验证',unit:''},{set:'TA_Test',name:'Clearance',type:'number',value:25,unit:'mm'}]});
  add('PIPE-HOLLOW','pipe',{kind:'segment',start:[2,4,-1],end:[4,7,5],section:'circle',diameter:.2,wallThickness:.02},{typeId:'TYPE-PIPE',materialId:null,systemId:'SYS-WATER'});
  add('DUCT-HOLLOW','duct',{kind:'segment',start:[3,1,1],end:[5,4,2],section:'rectangle',width:.8,height:.5,wallThickness:.02});
  add('CABLETRAY','cabletray',{kind:'segment',start:[1,8,2],end:[10,8,2],section:'rectangle',width:.4,height:.15,wallThickness:.01});
  add('FOOTING','foundation',{kind:'box',x:-1,y:0,z:-1,width:1.2,depth:1.5,height:.8,rotation:-15});
  add('EQUIPMENT','equipment',{kind:'box',x:9,y:2,z:.2,width:1.5,depth:.8,height:1.8,rotation:0},{materialId:'MAT-UNKNOWN'});
  add('RAILING','railing',{kind:'segment',start:[1,2,1],end:[8,2,1],section:'circle',diameter:.05,wallThickness:0});
  add('FURNITURE','furniture',{kind:'extrusion',profile:[[1,1],[5,1],[5,2],[3,2],[3,4],[1,4]],holes:[[[1.5,1.5],[2.5,1.5],[2.5,2.5],[1.5,2.5]]],z:0,height:.7});
  add('SLAB-POLYGON','slab',{kind:'extrusion',profile:[[0,0],[8,0],[8,6],[0,6]],holes:[[[2,2],[4,2],[4,4],[2,4]]],z:3,height:.25});
  add('ROOF-CUSTOM','roof',{kind:'box',x:0,y:0,z:4,width:8,depth:6,height:.2,rotation:10});
  p.bim.suppressedDerivedIds=['slab-'+levelId];
  p.bim.assignments=[{objectId:p.walls[0].id,typeId:null,materialId:'MAT-UNKNOWN',systemId:null,phase:'existing',classification:{system:'User fixture classification',code:'W-EXIST',name:'保留墙'},properties:[{set:'Pset_WallCommon',name:'IsExternal',type:'boolean',value:true,unit:''}]}];
  p.bim.issues=[{id:'ISSUE-1',title:'梁/管协调 <测试>',status:'in-progress',priority:'high',discipline:'coordination',assignedTo:'设计组',description:'审查 A&B 的空间关系',elementIds:['BEAM-SLOPED','PIPE-HOLLOW',p.walls[0].id],createdAt:date,modifiedAt:date,comments:[{id:'COMMENT-1',author:'工程师',text:'请复核 <管线>，保留实体 ID。',createdAt:date},{id:'COMMENT-2',author:'',text:'匿名本地记录',createdAt:date}],viewpoint:{eye:[30,10,20],direction:[-1,1,-1],up:[-1,1,2],scale:30}}];
  return normalizeBuildingProject(p);
}
function python(args){return spawnSync('python',args,{cwd:root,encoding:'utf8',maxBuffer:4_000_000});}
function temporary(prefix){return fs.mkdtempSync(path.join(os.tmpdir(),prefix));}
const asFiles=map=>[...map].map(([name,content])=>({name,content}));

test('v1 IFC stays free of v2 payload, while enhanced export contains real authored IFC classes',async()=>{
  const legacy=createBuildingProject(),text=exportBuildingIFC(legacy,options);
  assert.doesNotMatch(text,/TA_InternalRoundtrip|IFCMATERIAL\(/);
  const p=fixture(),before=structuredClone(p),ifc=exportBIMIFC(p,options);
  for(const cls of ['IFCCOLUMN','IFCBEAM','IFCFOOTING','IFCPIPESEGMENT','IFCDUCTSEGMENT','IFCCABLECARRIERSEGMENT','IFCBUILDINGELEMENTPROXY','IFCRAILING','IFCFURNITURE','IFCSLAB','IFCMATERIAL','IFCRELDEFINESBYTYPE','IFCRELASSOCIATESMATERIAL','IFCRELASSOCIATESCLASSIFICATION','IFCDISTRIBUTIONSYSTEM'])assert.match(ifc,new RegExp('='+cls+'\\('));
  assert.match(ifc,/IFCCIRCLEHOLLOWPROFILEDEF/);assert.match(ifc,/IFCRECTANGLEHOLLOWPROFILEDEF/);assert.match(ifc,/IFCARBITRARYPROFILEDEFWITHVOIDS/);
  assert.match(ifc,/Qto_WallBaseQuantities/);assert.match(ifc,/TA_GeometricQuantities/);assert.equal(ifc,exportBuildingIFC(p,options));assert.deepEqual(p,before);
  assert.throws(()=>exportBuildingOBJ(p),/BIM 工作台/);await assert.rejects(()=>createBuildingDelivery(p),/BIM 工作台/);
});

test('IFC GUIDs remain stable through geometric and semantic revisions, including base v1 identities',()=>{
  const p=fixture(),first=buildingIFCRegistry(p),modified=applyBimCommands(p,[{op:'update',collection:'elements',id:'COLUMN-R',changes:{name:'改名后柱',geometry:{...p.bim.elements[0].geometry,height:3.4}}},{op:'update',collection:'materials',id:'MAT-STEEL',changes:{density:7900}}]);
  const map=new Map(buildingIFCRegistry(modified).map(r=>[r.objectId,r.ifcGuid]));for(const r of first)assert.equal(r.ifcGuid,map.get(r.objectId));
  assert.equal(new Set(first.map(r=>r.ifcGuid)).size,first.length);assert.ok(first.every(r=>/^[0-3][0-9A-Za-z_$]{21}$/.test(r.ifcGuid)));
  assert.equal(first.find(r=>r.objectId===p.walls[0].id).ifcGuid,buildingIFCGuid(p.id,'wall:'+p.walls[0].id));
  assert.equal(first.some(r=>r.objectId===p.bim.suppressedDerivedIds[0]),false);
});

test('native IFC roundtrip checks actual entity values and returns a fully editable project',()=>{
  const p=fixture(),ifc=exportBIMIFC(p,options),result=importBIMIFC(ifc);
  assert.equal(result.validation.status,'passed',JSON.stringify(result));assert.equal(result.validation.independentOCC,'not-run-in-browser');assert.deepEqual(result.project,p);
  const edited=applyBimCommands(result.project,[{op:'update',collection:'elements',id:'PIPE-HOLLOW',changes:{geometry:{...p.bim.elements.find(e=>e.id==='PIPE-HOLLOW').geometry,diameter:.3}}}]);assert.equal(edited.revision,p.revision+1);assert.notEqual(exportBIMIFC(edited,options),ifc);
  const geometric=ifc.replace(/(=IFCEXTRUDEDAREASOLID\([^;\n]+,)([-+\d.E]+)(\);)/,(_,a,n,b)=>a+(Number(n)+.2).toFixed(8)+b);assert.notEqual(geometric,ifc);
  const metadata=ifc.replace("IFCBOOLEAN(.F.)","IFCBOOLEAN(.T.)");assert.notEqual(metadata,ifc);
  const missing=ifc.replace(/^#\d+=IFCRELASSOCIATESMATERIAL\([^\n]+\n/m,'');assert.notEqual(missing,ifc);
  for(const damaged of [geometric,metadata,missing]){const rejected=importBIMIFC(damaged);assert.equal(rejected.project,null);assert.equal(rejected.validation.status,'rejected');assert.match(rejected.diagnostics[0].message,/实体|属性|关联/);}
  const external=importBIMIFC(exportBuildingIFC(createBuildingProject(),options));assert.equal(external.project,null);assert.match(external.diagnostics[0].message,/外部 IFC|元数据/);
});

test('native IFC point precision is versioned, independently measured and backward compatible',async()=>{
  const {reconstructLegacyBuildingIFCForValidation}=await import('../dist/core/building-io.js');
  const p=fixture(),id='SYNTHETIC-PRECISION-SLAB',profile=[[1.234567891234,2.345678912345],[11.345678904321,2.345678912345],[11.345678904321,17.456789084321],[1.234567891234,17.456789084321]];
  p.bim.elements.push({id,name:id,category:'slab',levelId:p.levels[0].id,geometry:{kind:'extrusion',profile,holes:[],z:3,height:.25},properties:[{set:'Review',name:'QuantityEligible',type:'boolean',value:false,unit:''}]});
  const project=normalizeBuildingProject(p),guid=buildingIFCRegistry(project).find(v=>v.objectId===id).ifcGuid;
  // Independent, narrowly scoped STEP reader. Follow actual representation refs,
  // not the embedded canonical JSON or platform quantity implementation.
  function footprint(ifc){
    const rows=new Map([...ifc.matchAll(/^#(\d+)=(IFC\w+)\((.*)\);$/gm)].map(m=>['#'+m[1],{type:m[2],body:m[3]}]));
    const read=(ref,type)=>{const r=rows.get(ref);assert.equal(r?.type,type);return r.body;};
    const refs=body=>[...body.matchAll(/#\d+/g)].map(m=>m[0]);
    const products=[...rows.values()].filter(v=>v.type==='IFCSLAB'&&v.body.startsWith("'"+guid+"',"));assert.equal(products.length,1);
    const [,rep]=refs(products[0].body),body=refs(read(rep,'IFCPRODUCTDEFINITIONSHAPE'))[0],solid=refs(read(body,'IFCSHAPEREPRESENTATION'))[1],ring=refs(read(refs(read(solid,'IFCEXTRUDEDAREASOLID'))[0],'IFCARBITRARYCLOSEDPROFILEDEF'))[0];
    const points=refs(read(ring,'IFCPOLYLINE')),xy=points.map(ref=>read(ref,'IFCCARTESIANPOINT').slice(1,-1).split(',').map(Number));assert.equal(xy.length,5);assert.deepEqual(xy[0],xy[4]);
    const area=Math.abs((xy[1][0]-xy[0][0])*(xy[2][1]-xy[1][1]));return {area,xy,first:points[0]};
  }
  const exact=(profile[1][0]-profile[0][0])*(profile[2][1]-profile[1][1]);
  const current=exportBIMIFC(project,options),historical=reconstructLegacyBuildingIFCForValidation(project,options,false),oldest=reconstructLegacyBuildingIFCForValidation(project,options,true);
  const measured=footprint(current),old=footprint(historical);assert.ok(Math.abs(old.area-exact)>1e-9);assert.ok(Math.abs(measured.area-exact)<1e-9);
  assert.deepEqual(measured.xy.slice(0,4),profile);assert.match(current,/CartesianPointPrecisionPolicy/);assert.doesNotMatch(historical,/CartesianPointPrecisionPolicy/);
  for(const text of [current,historical,oldest])assert.deepEqual(importBIMIFC(text).project,project);
  const damaged=current.replace(new RegExp('^'+measured.first+'=IFCCARTESIANPOINT\\(.*\\);$','m'),measured.first+'=IFCCARTESIANPOINT((1.25,2.345678912345));');assert.notEqual(damaged,current);
  for(const text of [damaged,current.replace('decimal12-v1','unknown-policy'),historical.replace(new RegExp('^'+old.first+'=IFCCARTESIANPOINT\\(.*\\);$','m'),old.first+'=IFCCARTESIANPOINT((1.25,2.34567891));')])assert.equal(importBIMIFC(text).validation.status,'rejected');
});

test('BCF 2.1 retains actual topic, comments, GUID selections and camera through import',async()=>{
  const p=fixture(),bcf=exportBIMBCF(p,{...options,author:'协调组'}),files=await readBCFArchive(bcf);
  const names=[...files.keys()];assert.ok(names.includes('bcf.version'));assert.ok(names.some(n=>/^[a-f0-9-]{36}\/markup\.bcf$/.test(n)));
  const markup=decoder.decode(files.get(names.find(n=>n.endsWith('/markup.bcf'))));assert.match(markup,/&lt;测试&gt;/);assert.match(markup,/<Comment Guid=/);assert.doesNotMatch(markup,/<测试>/);
  const {issues,diagnostics}=await importBIMBCF(bcf,p);assert.equal(diagnostics.length,0);assert.equal(issues[0].id,p.bim.issues[0].id);assert.deepEqual(issues[0].elementIds,p.bim.issues[0].elementIds);assert.deepEqual(issues[0].comments,p.bim.issues[0].comments);
  assert.equal(issues[0].viewpoint.scale,30);for(const k of ['eye','direction','up'])for(let i=0;i<3;i++)assert.ok(Math.abs(issues[0].viewpoint[k][i]-p.bim.issues[0].viewpoint[k][i])<1e-8);
  const merged=applyBimCommands(p,[{op:'update',collection:'issues',id:issues[0].id,changes:Object.fromEntries(Object.entries(issues[0]).filter(([k])=>k!=='id'))}]);assert.equal(merged.bim.issues[0].title,p.bim.issues[0].title);
});

test('unknown BCF GUIDs produce explicit unresolved diagnostics instead of binding an authoring ID',async()=>{
  const p=fixture(),files=await readBCFArchive(exportBIMBCF(p,options)),name=[...files.keys()].find(n=>n.endsWith('.bcfv')),original=decoder.decode(files.get(name)),unknown=buildingIFCGuid('external-project','unknown');
  files.set(name,original.replace(/IfcGuid="[^"]+"/,'IfcGuid="'+unknown+'"'));
  const result=await importBIMBCF(createBCFArchive(asFiles(files)),p);assert.equal(result.issues[0].elementIds.length,2);assert.ok(result.diagnostics.some(d=>d.code==='unresolved-ifc-guids'&&d.ifcGuids.includes(unknown)));
});

test('BCF ZIP rejects unsafe paths, duplicate entries, corruption, excessive declarations and XML entities',async()=>{
  assert.throws(()=>createBCFArchive([{name:'../markup.bcf',content:'x'}]),/路径/);assert.throws(()=>createBCFArchive([{name:'a',content:'x'},{name:'a',content:'y'}]),/重复/);
  const p=fixture(),bcf=exportBIMBCF(p,options),corrupt=bcf.slice();corrupt[45]^=1;await assert.rejects(()=>readBCFArchive(corrupt),/CRC|一致|路径/);
  const huge=bcf.slice(),v=new DataView(huge.buffer),end=huge.length-22,central=v.getUint32(end+16,true);v.setUint32(central+24,33*1024*1024,true);await assert.rejects(()=>readBCFArchive(huge),/32 MiB/);
  const files=await readBCFArchive(bcf),name=[...files.keys()].find(n=>n.endsWith('markup.bcf'));files.set(name,decoder.decode(files.get(name)).replace('<Markup>','<!DOCTYPE Markup [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><Markup>'));await assert.rejects(()=>importBIMBCF(createBCFArchive(asFiles(files)),p),/声明/);
});

test('BCF reader accepts real DEFLATE ZIP and rejects Unix symlink entries',async()=>{
  const dir=temporary('ta-bcf-deflate-');try{
    const p=fixture(),source=path.join(dir,'source.bcfzip'),target=path.join(dir,'compressed.bcfzip'),link=path.join(dir,'symlink.bcfzip');fs.writeFileSync(source,exportBIMBCF(p,options));
    const r=python(['-c','import sys,zipfile\nwith zipfile.ZipFile(sys.argv[1]) as a,zipfile.ZipFile(sys.argv[2],"w",compression=zipfile.ZIP_DEFLATED) as b:\n for n in a.namelist(): b.writestr(n,a.read(n))\nwith zipfile.ZipFile(sys.argv[3],"w") as z:\n i=zipfile.ZipInfo("bcf.version");i.create_system=3;i.external_attr=(0o120777<<16);z.writestr(i,"outside")\n',source,target,link]);assert.equal(r.status,0,r.stderr);
    assert.equal((await importBIMBCF(fs.readFileSync(target),p)).issues.length,1);await assert.rejects(()=>readBCFArchive(fs.readFileSync(link)),/符号链接/);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('independent IfcOpenShell native OCC and official BCF XSD verify real geometry, semantics and exchange references',{timeout:120000},async()=>{
  const dir=temporary('ta-bim-exchange-');try{
    const p=fixture(),zip=path.join(dir,'delivery.zip'),report=path.join(dir,'report.json'),imported=path.join(dir,'imported.json');fs.writeFileSync(zip,await createBimDelivery(p,options));
    const result=python(['scripts/validate-bim-files.py','--zip',zip,'--output',report,'--import-output',imported]);assert.equal(result.status,0,result.stderr||result.stdout);
    const data=JSON.parse(fs.readFileSync(report));assert.equal(data.status,'passed');assert.equal(data.ifc.schemaErrors,0);assert.equal(data.ifc.authoredGeometryChecks.length,p.bim.elements.length);assert.ok(data.ifc.authoredGeometryChecks.some(c=>c.profile==='IfcCircleHollowProfileDef'));assert.ok(data.ifc.authoredGeometryChecks.some(c=>c.profile==='IfcArbitraryProfileDefWithVoids'));assert.equal(data.ifc.materials,2);assert.equal(data.ifc.systems,1);assert.ok(data.ifc.typedProperties>=5);assert.equal(data.bcf.topics,1);assert.equal(data.bcf.comments,2);assert.equal(data.bcf.selectedComponents,3);assert.equal(data.bcf.ifcReferenceValidation,'passed');assert.equal(data.schedules.status,'passed');assert.equal(data.drawings.sheets,p.levels.length+4*p.buildings.length);assert.ok(data.drawings.crossFormatLines>0);assert.deepEqual(JSON.parse(fs.readFileSync(imported)),p);
    const files=await readBCFArchive(fs.readFileSync(zip)),manifest=JSON.parse(decoder.decode(files.get('manifest.json')));for(const f of manifest.files){assert.equal(sha(files.get(f.name)),f.sha256);assert.equal(files.get(f.name).length,f.sizeBytes);}
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('independent IFC reader rejects changed solids and material metadata even when the embedded project is untouched',{timeout:120000},()=>{
  const dir=temporary('ta-bim-tamper-');try{
    const p=fixture(),source=path.join(dir,'model.ifc'),native=path.join(dir,'project.json'),geometric=path.join(dir,'geometry.ifc'),semantic=path.join(dir,'material.ifc');fs.writeFileSync(source,exportBIMIFC(p,options));fs.writeFileSync(native,JSON.stringify(p));
    const mutation=python(['-c','import ifcopenshell,sys\nm=ifcopenshell.open(sys.argv[1]);e=m.by_type("IfcPipeSegment")[0];e.Representation.Representations[0].Items[0].SweptArea.WallThickness=0.03;m.write(sys.argv[2])\nm=ifcopenshell.open(sys.argv[1]);p=next(p for p in m.by_type("IfcPropertySingleValue") if p.Name=="MassDensity");p.NominalValue=m.createIfcMassDensityMeasure(999);m.write(sys.argv[3])\n',source,geometric,semantic]);assert.equal(mutation.status,0,mutation.stderr);
    for(const input of [geometric,semantic]){const result=python(['scripts/validate-bim-files.py','--ifc',input,'--project',native]);assert.notEqual(result.status,0);assert.match(result.stderr,/failed/);}
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('receiving concurrent BCF packages preserves newer topic fields, independent comments and edit conflicts',async()=>{
  const project=fixture(),issue=project.bim.issues[0];
  const base=exportBIMBCF(project,options), stamp=Date.parse(issue.modifiedAt);
  const later=new Date(stamp+60000).toISOString();
  const note={id:'SITE-QA',author:'Receiving',text:'local finding',createdAt:later};
  const local=applyBimCommands(project,[{op:'update',collection:'issues',id:issue.id,
    changes:{status:'in-progress',modifiedAt:later,comments:[...issue.comments,note]}}]);
  const stale=await prepareBIMBCFImport(base,local);
  assert.deepEqual(stale.commands,[]);assert.equal(stale.diagnostics[0].code,'stale-topic');
  const remote={id:'REMOTE',author:'Peer',text:'independent note',createdAt:issue.modifiedAt};
  const branches=exportBIMBCF(project,{...options,issues:[{...issue,comments:[remote]}]});
  const partial=await prepareBIMBCFImport(branches,local);assert.equal(partial.commands.length,1);
  assert.deepEqual(Object.keys(partial.commands[0].changes),['comments']);
  const merged=applyBimCommands(local,partial.commands);
  assert.equal(merged.bim.issues[0].status,'in-progress');assert.equal(merged.bim.issues[0].comments.length,issue.comments.length+2);
  assert.deepEqual((await prepareBIMBCFImport(branches,merged)).commands,[]);
  const concurrent=exportBIMBCF(local,{...options,issues:[{...local.bim.issues[0],title:'parallel title',
    comments:[{...note,text:'incompatible edit'}]}]});
  const conflict=await prepareBIMBCFImport(concurrent,local);
  assert.deepEqual(conflict.commands,[]);
  assert.deepEqual(conflict.diagnostics.map(d=>d.code),['concurrent-topic','conflicting-comment']);
  assert.deepEqual(conflict.diagnostics[0].fields,['title']);
});

test('receiving a later BCF revision resolves the topic UUID without native labels and keeps all local comments',async()=>{
  const p=fixture(),issue=p.bim.issues[0];
  const stamp=new Date(Date.parse(issue.modifiedAt)+60000).toISOString();
  const next={...issue,status:'in-progress',modifiedAt:stamp,elementIds:issue.elementIds.slice(1),comments:[]};
  const files=await readBCFArchive(exportBIMBCF(p,{...options,issues:[next]}));
  const mark=[...files.keys()].find(n=>n.endsWith('markup.bcf'));
  files.set(mark,decoder.decode(files.get(mark)).replace(/<Labels>TensorArchitectId:[^<]+<\/Labels>/,''));
  const bytes=createBCFArchive(asFiles(files)),received=await prepareBIMBCFImport(bytes,p);
  assert.equal(received.commands[0].op,'update');assert.equal(received.commands[0].id,issue.id);
  const saved=applyBimCommands(p,received.commands);
  assert.deepEqual(saved.bim.issues[0].comments,issue.comments);
  assert.equal(saved.bim.issues[0].status,'in-progress');assert.deepEqual(saved.bim.issues[0].elementIds,next.elementIds);
  assert.deepEqual((await prepareBIMBCFImport(bytes,saved)).commands,[]);
  const view=[...files.keys()].find(n=>n.endsWith('.bcfv'));
  files.set(view,decoder.decode(files.get(view)).replace(/IfcGuid="[^"]+"/,'IfcGuid="0000000000000000000001"'));
  const incomplete=await prepareBIMBCFImport(createBCFArchive(asFiles(files)),p);
  assert.deepEqual(incomplete.commands,[]);assert.ok(incomplete.diagnostics.some(d=>d.code==='topic-references-incomplete'));
});

test('BCF receiving validates more than one command batch before publishing to the document',async()=>{
  const project=fixture(),base=project.bim.issues[0];
  const make=count=>exportBIMBCF(project,{...options,issues:Array.from({length:count},(_,i)=>({...base,id:'BULK-'+i,comments:[],elementIds:[]}))});
  const original=structuredClone(project);
  const large=await prepareBIMBCFImport(make(301),project);
  assert.equal(large.project.bim.issues.length,project.bim.issues.length+301);
  assert.equal(large.outcomes.filter(o=>o.topicAction==='added').length,301);
  await assert.rejects(()=>prepareBIMBCFImport(make(500),project),/500/);
  assert.deepEqual(project,original);
});

test('native STEP reopens large canonical X2 text with supplementary characters and escaped quotes twice',()=>{
  const p=createBimProject({id:'SYNTHETIC-MEMORY',name:"Public O'Brien",floorCount:1,width:32,depth:24});
  p.bim.issues=Array.from({length:2},(_,i)=>({id:'I'+i,title:'Public 📐',createdAt:date,
    comments:Array.from({length:160},(_,j)=>({id:'C'+j,createdAt:date,text:"公开 O'Brien 📐".repeat(240)}))}));
  const model=normalizeBuildingProject(p),ifc=exportBIMIFC(model,options);
  assert(Buffer.byteLength(ifc)>4000000);
  assert(ifc.includes("Public O''Brien"));
  for(let i=0;i<2;i++){
    const checked=importBIMIFC(ifc);
    assert.equal(checked.validation.status,'passed');
    assert.deepEqual(checked.project,model);
  }
});
test('native STEP rejects broken long X2 payloads and unterminated quoted text',()=>{
  const p=fixture();
  p.bim.issues[0].comments=[{id:'U',author:'A',text:"\uFEFF'📐文".repeat(760),createdAt:date}];
  const model=normalizeBuildingProject(p),text=exportBIMIFC(model,options);
  assert.deepEqual(importBIMIFC(text).project,model);
  const index=text.indexOf('\\X2\\',text.indexOf("'CanonicalProject'"));
  assert(index>0);
  for(const corrupted of [text.slice(0,index+4)+'Q'+text.slice(index+5),
    text.slice(0,index+4)+text.slice(index+5),text.slice(0,index+5)+'\nENDSEC;\nEND-ISO-10303-21;']){
    const bad=importBIMIFC(corrupted);
    assert.equal(bad.validation.status,'rejected');assert.equal(bad.project,null);
  }
});
