import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {IfcAPI} from 'web-ifc';
import {importIFCReference} from '../dist/core/bim-federation-import.js';
import {normalizeBimFederation,normalizeIfcReferenceModel} from '../dist/core/bim-federation-schema.js';
import {applyFederationCommands,importFederationReference,prepareFederationRevision,federationRevisionReceipt,federationObjects,referenceBoxCandidate,referenceToBimElement,federationObjectId} from '../dist/core/bim-federation.js';
import {createBimDemoProject,applyBimCommands,listBimObjects} from '../dist/core/bim-model.js';
import {exportBIMBCF,importBIMBCF,readBCFArchive,createBimDelivery} from '../dist/core/bim-exchange.js';
import {createBimDrawingView,createBimIssueDrawing} from '../dist/core/bim-drawings.js';
import {serializeBuildingProject,parseBuildingProject} from '../dist/core/building-io.js';
const root=new URL('./fixtures/ifc-external/',import.meta.url),reference=JSON.parse(fs.readFileSync(new URL('reference.json',root))),api=new IfcAPI();await api.Init();
const models=[];for(const f of reference.fixtures)models.push(await importIFCReference(fs.readFileSync(new URL(f.filename,root)),{api,sourceName:f.filename,now:()=> '2026-12-06T00:00:00.000Z'}));
api.Dispose?.();
const minus=(a,b)=>a.map((v,i)=>v-b[i]),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dot=(a,b)=>a.reduce((n,v,i)=>n+v*b[i],0);
export function meshMetrics(mesh){const vertices=[];for(let i=0;i<mesh.positions.length;i+=3)vertices.push(mesh.positions.slice(i,i+3));const min=[0,1,2].map(i=>Math.min(...vertices.map(v=>v[i]))),max=[0,1,2].map(i=>Math.max(...vertices.map(v=>v[i])));let area=0,volume=0;for(let i=0;i<mesh.indices.length;i+=3){const [a,b,c]=mesh.indices.slice(i,i+3).map(j=>vertices[j]);area+=Math.hypot(...cross(minus(b,a),minus(c,a)))/2;volume+=dot(minus(a,min),cross(minus(b,min),minus(c,min)))/6;}return {bounds:{min,max},volume:Math.abs(volume),surfaceArea:area};}

test('external IFC: three independently generated schemas/units/rotations match OCC geometry and source GUIDs',()=>{
  for(let i=0;i<models.length;i++){const m=models[i],expected=reference.fixtures[i];assert.equal(m.sourceSHA256,expected.sourceSHA256);assert.equal(m.elements.length,expected.products.length);assert.equal(m.units.lengthName,expected.lengthUnit);
    for(const product of expected.products){const e=m.elements.find(e=>e.guid===product.guid);assert.ok(e,product.name+' source GUID');assert.equal(e.ifcClass,product.ifcClass);assert.equal(!!e.mesh,product.hasRepresentation);
      if(e.mesh){const q=meshMetrics(e.mesh),curved=e.ifcClass==='IFCPIPESEGMENT',tol=curved?.0015:1e-5;for(const side of ['min','max'])for(let axis=0;axis<3;axis++)assert.ok(Math.abs(q.bounds[side][axis]-product.bounds[side][axis])<tol,product.name+' '+side+'/'+axis);assert.ok(Math.abs(q.volume-product.volume)/product.volume<(curved?.01:1e-5),product.name+' volume');assert.ok(Math.abs(q.surfaceArea-product.surfaceArea)/product.surfaceArea<(curved?.01:1e-5),product.name+' area');}
    }
  }
});
test('indexed box geometry shares exact positions within a placement and preserves its triangles',()=>{
  const column=models[1].elements.find(e=>e.ifcClass==='IFCCOLUMN');
  const {positions,indices,groups}=column.mesh;
  assert.equal(positions.length/3,8);
  assert.equal(indices.length/3,12);
  assert.deepEqual(groups.map(({start,count})=>[start,count]),[[0,36]]);
  assert.equal(new Set(indices).size,8);
  const triangles=[];
  for(let i=0;i<indices.length;i+=3)triangles.push(indices.slice(i,i+3));
  assert.ok(triangles.every(face=>new Set(face).size===3));
});

test('external IFC retains properties, types, materials, spatial ancestry, missing-geometry objects',()=>{
  const m=models[0],column=m.elements.find(e=>e.ifcClass==='IFCCOLUMN'),voidObject=m.elements.find(e=>e.ifcClass==='IFCOPENINGELEMENT');assert.equal(column.type.name,'C-400x500');assert.equal(column.type.properties[0].value,30);assert.equal(column.materials[0].name,'Concrete C30 independent');assert.equal(column.properties.find(p=>p.name==='LoadBearing').value,true);assert.equal(column.levelName,'Source level 01');assert.equal(voidObject.levelName,column.levelName);assert.equal(m.elements.find(e=>e.name==='Metadata-only equipment').geometryStatus,'no-representation');assert.ok(m.diagnostics.some(d=>d.code==='NO_REPRESENTATION'));
});
test('federation placement, persistence, revision checks and quota/schema failures are explicit and atomic',()=>{
  const p=createBimDemoProject(),withModel=applyFederationCommands(p,[{op:'add',model:models[1]}]);assert.equal(p.bim.federation,undefined);assert.deepEqual(parseBuildingProject(serializeBuildingProject(withModel)).bim.federation,withModel.bim.federation);
  const before=federationObjects(withModel),moved=applyFederationCommands(withModel,[{op:'transform',id:models[1].id,transform:{translation:[10,20,30],rotationZ:90}}]),after=federationObjects(moved);
  const a=before[0].faces[0].points[0],b=after[0].faces[0].points[0];assert.ok(Math.abs(b[0]-(-a[1]+10))<1e-8);assert.ok(Math.abs(b[1]-(a[0]+20))<1e-8);assert.ok(Math.abs(b[2]-(a[2]+30))<1e-8);
  assert.throws(()=>applyFederationCommands(moved,[{op:'remove',id:models[1].id}],{expectedRevision:p.revision}),/过期/);
  assert.throws(()=>normalizeBimFederation({schemaVersion:1,models:[models[0],models[0]]}),/重复/);
  const bad=structuredClone(models[0]);bad.elements.find(e=>e.mesh).mesh.indices[0]=1e9;assert.throws(()=>normalizeIfcReferenceModel(bad),/索引/);
  assert.throws(()=>normalizeBimFederation({schemaVersion:1,models:[],extra:1}),/未知/);
});
test('controlled primitive conversion verifies shape, preserves source identity and rejects curved/holey/rotated candidates',()=>{
  let p=applyFederationCommands(createBimDemoProject(),[{op:'add',model:models[1]}]);const m=models[1],e=m.elements.find(e=>e.ifcClass==='IFCCOLUMN');assert.ok(referenceBoxCandidate(m,e).supported);
  const element=referenceToBimElement(p,m.id,e.expressId,{levelId:p.levels[0].id}),before=federationObjects(p).find(o=>o.expressId===e.expressId);p=applyBimCommands(p,[{op:'add',collection:'elements',value:element}]);const after=listBimObjects(p).find(o=>o.id===element.id);for(const side of ['min','max'])for(let a=0;a<3;a++)assert.ok(Math.abs(before.bounds[side][a]-after.bounds[side][a])<1e-7);assert.equal(element.properties.find(v=>v.name==='GUID').value,e.guid);
  assert.equal(referenceBoxCandidate(models[0],models[0].elements.find(e=>e.ifcClass==='IFCCOLUMN')).supported,false);assert.equal(referenceBoxCandidate(m,m.elements.find(e=>e.ifcClass==='IFCWALL')).supported,false);assert.equal(referenceBoxCandidate(m,m.elements.find(e=>e.ifcClass==='IFCPIPESEGMENT')).supported,false);
});
test('BCF preserves external source GUIDs/file identity and protected issue refs',async()=>{
  let p=applyFederationCommands(createBimDemoProject(),[{op:'add',model:models[1]}]);const m=models[1],e=m.elements.find(e=>e.ifcClass==='IFCCOLUMN'),objectId=federationObjectId(m.id,e.expressId),issue={id:'ISSUE-EXTERNAL',title:'External/native coordination',status:'open',priority:'high',discipline:'coordination',assignedTo:'',description:'Independent source alignment review',elementIds:[objectId,p.bim.elements[0].id],createdAt:'2026-12-06T00:00:00.000Z',modifiedAt:'2026-12-06T00:00:00.000Z',comments:[],viewpoint:null};p=applyBimCommands(p,[{op:'add',collection:'issues',value:issue}]);
  assert.throws(()=>applyFederationCommands(p,[{op:'remove',id:m.id}]),/不存在的构件/);
  const archive=exportBIMBCF(p),files=await readBCFArchive(archive),xml=[...files.values()].map(b=>new TextDecoder().decode(b)).join('\n');assert.ok(xml.includes(e.guid));assert.ok(xml.includes(m.sourceName));const imported=await importBIMBCF(archive,p);assert.deepEqual(imported.issues[0].elementIds,issue.elementIds);assert.equal(imported.diagnostics.length,0);
});
test('BCF viewpoints make a selected IFC space visible',async()=>{
  const p=createBimDemoProject(), id=p.spaces[0].id;
  const file=exportBIMBCF(p,{issues:[{id:'SPACE-QA',title:'Room audit',elementIds:[id]}]});
  const entries=await readBCFArchive(file);
  const viewpoint=[...entries].find(([name])=>name.endsWith('.bcfv'));
  assert.match(new TextDecoder().decode(viewpoint[1]),/SpacesVisible="true"/);
});

test('BCF duplicate source GUIDs resolve with explicit namespaced authoring IDs',async()=>{
  const m=models[1],copy={...structuredClone(m),id:'SECOND-SOURCE'},e=m.elements.find(e=>e.ifcClass==='IFCCOLUMN');let p=applyFederationCommands(createBimDemoProject(),[{op:'add',model:m},{op:'add',model:copy}]);const ids=[federationObjectId(m.id,e.expressId),federationObjectId(copy.id,e.expressId)];p=applyBimCommands(p,[{op:'add',collection:'issues',value:{id:'DUPLICATE-GUID',title:'Repeated source placement',status:'open',priority:'normal',discipline:'coordination',assignedTo:'',description:'',elementIds:ids,createdAt:'2026-12-06T00:00:00Z',modifiedAt:'2026-12-06T00:00:00Z',comments:[],viewpoint:null}}]);assert.deepEqual((await importBIMBCF(exportBIMBCF(p),p)).issues[0].elementIds,ids);
});
test('delivery states the scope of external references without implying merged native IFC',async()=>{
  const p=applyFederationCommands(createBimDemoProject(),[{op:'add',model:models[1]}]),files=await readBCFArchive(await createBimDelivery(p)),index=JSON.parse(new TextDecoder().decode(files.get('references/index.json')));assert.equal(index.nativeIfcContainsReferences,false);assert.equal(index.originalSourceFilesIncluded,false);assert.equal(index.models[0].sourceSHA256,models[1].sourceSHA256);
});

test('selected IFC geometry keeps every source product and extends the same placed reference without changing issue IDs',async()=>{
  const source=models[1], bytes=fs.readFileSync(new URL(reference.fixtures[1].filename,root));
  const [first,second]=source.elements.filter(e=>e.mesh && e.guid);
  const api=new IfcAPI();await api.Init();
  try {
    const read=geometryGuids=>importIFCReference(bytes,{api,geometryGuids});
    await assert.rejects(read([]),/至少一个/);
    await assert.rejects(read([first.guid,first.guid]),/重复/);
    await assert.rejects(read(['0000000000000000000000']),/不在/);
    const a=await read([first.guid]),b=await read([second.guid]);
    assert.deepEqual(a.elements.map(e=>[e.expressId,e.guid,e.properties]),source.elements.map(e=>[e.expressId,e.guid,e.properties]));
    assert.deepEqual(a.elements.find(e=>e.guid===first.guid).mesh,first.mesh);
    assert.equal(a.elements.find(e=>e.guid===second.guid).geometryStatus,'outside-selection');
    assert.throws(()=>normalizeIfcReferenceModel({...a,geometryGuids:undefined}),/选择范围/);
    assert.throws(()=>normalizeIfcReferenceModel({...a,geometryGuids:[second.guid]}),/选择范围/);
    let p=importFederationReference(createBimDemoProject(),a);
    const transform={translation:[2,5,1],rotationZ:15};
    p=applyFederationCommands(p,[{op:'transform',id:a.id,transform},{op:'visibility',id:a.id,visible:false}]);
    const ref=federationObjectId(a.id,first.expressId);
    p=applyBimCommands(p,[{op:'add',collection:'issues',value:{id:'SCOPE',title:'Geometry receiving',elementIds:[ref],createdAt:'2026-12-10T00:00:00Z',modifiedAt:'2026-12-10T00:00:00Z',status:'open',priority:'normal',discipline:'coordination'}}]);
    p=importFederationReference(p,b);
    const restored=parseBuildingProject(serializeBuildingProject(p)),[combined]=restored.bim.federation.models;
    assert.deepEqual(combined.geometryGuids,[first.guid,second.guid]);
    assert.deepEqual(combined.transform,transform);assert.equal(combined.visible,false);
    assert.deepEqual(combined.elements.filter(e=>e.mesh).map(e=>e.guid).sort(),[first.guid,second.guid].sort());
    assert.deepEqual(restored.bim.issues.find(i=>i.id==='SCOPE').elementIds,[ref]);
    const files=await readBCFArchive(await createBimDelivery(restored));
    const index=JSON.parse(new TextDecoder().decode(files.get('references/index.json'))).models[0];
    assert.deepEqual(index.geometryGuids,combined.geometryGuids);
    assert.equal(index.geometryOutsideSelection,combined.elements.filter(e=>e.geometryStatus==='outside-selection').length);
    const complete=importFederationReference(restored,source).bim.federation.models[0];
    assert.equal(complete.geometryGuids,undefined);assert.deepEqual(complete.elements,source.elements);
  } finally {api.Dispose();}
});


test('issue drawings project exactly the requested native and placed IFC objects and reject unavailable meshes',()=>{
  const model=models[1],column=model.elements.find(e=>e.ifcClass==='IFCCOLUMN');
  const other=model.elements.find(e=>!e.mesh),id=federationObjectId(model.id,column.expressId);
  const demo=createBimDemoProject(),native=demo.bim.elements.find(e=>e.category==='beam');
  const source=applyFederationCommands(demo,[{op:'add',model}]);
  const issue={id:'DRAW-ISSUE',title:'Locator',elementIds:[id,native.id],status:'open',priority:'normal',
    discipline:'coordination',createdAt:'2026-12-10T00:00:00Z',modifiedAt:'2026-12-10T00:00:00Z'};
  const p=applyBimCommands(source,[{op:'add',collection:'issues',value:issue}]);
  const original=createBimIssueDrawing(p,issue.id);
  assert.deepEqual(original.index.objects.map(o=>o.objectId),issue.elementIds);
  assert.match(original.svg,/data-register-number="1"/);
  assert.ok(original.svg.includes(column.guid));assert.ok(original.dxf.includes('sourceSHA256='+model.sourceSHA256));
  assert.doesNotMatch(original.svg,/data-cut-position/);
  assert.equal(original.index.objects[1].source,'bim');
  const shifted=applyFederationCommands(p,[{op:'transform',id:model.id,transform:{translation:[11,-7,4],rotationZ:90}},
    {op:'visibility',id:model.id,visible:false}]);
  const moved=createBimIssueDrawing(shifted,issue.id),bounds=original.index.objects[0].worldBounds;
  assert.ok(Math.abs(moved.index.objects[0].worldBounds.min[0]-(11-bounds.max[1]))<1e-7);
  assert.ok(Math.abs(moved.index.objects[0].worldBounds.max[1]-(bounds.max[0]-7))<1e-7);
  assert.deepEqual(moved.index.objects[1],original.index.objects[1]);
  assert.ok(createBimDrawingView(shifted,{kind:'elevation',objectIds:[id]}).objects.includes(id));
  const partial=applyBimCommands(p,[{op:'update',collection:'issues',id:issue.id,
    changes:{elementIds:[id,federationObjectId(model.id,other.expressId)]}}]);
  assert.throws(()=>createBimIssueDrawing(partial,issue.id),/缺少可投影/);
  assert.throws(()=>createBimIssueDrawing(p,'missing'),/没有关联构件/);
});


test('IFC revision updates issue and reinforcement links by source GUID and preserves earlier document content',()=>{
  const prior=models[1],column=prior.elements.find(e=>e.ifcClass==='IFCCOLUMN');
  const originalId=federationObjectId(prior.id,column.expressId),newStep=1000001;
  const p=applyFederationCommands(createBimDemoProject(),[{op:'add',model:prior},
    {op:'transform',id:prior.id,transform:{translation:[2,4,6],rotationZ:30}},{op:'visibility',id:prior.id,visible:false}]);
  const bar={id:'TEST-BAR',name:'Test reinforcement',category:'rebar',levelId:p.levels[0].id,
    geometry:{kind:'segment',section:'circle',start:[0,0,0],end:[0,0,2],diameter:.016,wallThickness:0},
    properties:[{set:'TA_Reinforcement',name:'HostId',type:'text',value:originalId,unit:''}]};
  const stamp='2026-12-10T01:02:03.000Z',note={id:'REVIEW',author:'Coordinator',text:'Keep earlier finding',createdAt:stamp};
  const issue={id:'REVISED-SOURCE',title:'Electrical review',status:'in-progress',priority:'high',discipline:'coordination',
    createdAt:stamp,modifiedAt:stamp,comments:[note],elementIds:[originalId,bar.id]};
  const a=applyBimCommands(p,[{op:'add',collection:'elements',value:bar},{op:'add',collection:'issues',value:issue}]);
  const incoming=structuredClone(prior);incoming.id='IFC-QA-B';incoming.sourceSHA256='a'.repeat(64);incoming.sourceName='revision-B.ifc';
  const newColumn=incoming.elements.find(e=>e.guid===column.guid);
  newColumn.expressId=newStep;
  for(let i=0;i<newColumn.mesh.positions.length;i+=3)newColumn.mesh.positions[i]+=.5;
  const initial=serializeBuildingProject(a),result=prepareFederationRevision(a,prior.id,incoming),next=result.project;
  const id=federationObjectId(incoming.id,newStep),after=next.bim.issues.find(i=>i.id===issue.id);
  assert.deepEqual(after,{...a.bim.issues.find(i=>i.id===issue.id),elementIds:[id,bar.id]});
  assert.equal(next.bim.elements.find(e=>e.id===bar.id).properties.find(v=>v.name==='HostId').value,id);
  assert.equal(next.bim.federation.models[0].visible,false);assert.deepEqual(next.bim.federation.models[0].transform,a.bim.federation.models[0].transform);
  const oldMesh=federationObjects(a,{includeHidden:true,objectIds:new Set([originalId])})[0];
  const newMesh=federationObjects(next,{includeHidden:true,objectIds:new Set([id])})[0];
  assert.ok(Math.abs(newMesh.bounds.min[0]-oldMesh.bounds.min[0]-.5*Math.cos(Math.PI/6))<1e-8);
  assert.ok(Math.abs(newMesh.bounds.min[1]-oldMesh.bounds.min[1]-.25)<1e-8);
  assert.equal(next.revision,a.revision+1);assert.equal(next.bim.federation.models.length,1);assert.equal(serializeBuildingProject(a),initial);
  const restored=parseBuildingProject(serializeBuildingProject(next)),r=federationRevisionReceipt(restored,incoming.id);
  assert.equal(r.counts.stepChanges,1);assert.deepEqual(r.issueIds,[issue.id]);assert.deepEqual(r.rebarIds,[bar.id]);
  assert.equal(r.links.length,1);assert.equal(r.links[0].previousObjectId,originalId);assert.equal(r.links[0].objectId,id);
  assert.equal(prepareFederationRevision(restored,incoming.id,incoming).project,restored);
  const absent=structuredClone(incoming);absent.elements.find(e=>e.guid===column.guid).guid='0000000000000000000001';
  assert.throws(()=>prepareFederationRevision(a,prior.id,absent),/已关联构件/);
  const unrelated=structuredClone(incoming);unrelated.hierarchy.find(h=>h.ifcClass==='IFCPROJECT').guid='0000000000000000000002';
  assert.throws(()=>prepareFederationRevision(a,prior.id,unrelated),/IfcProject GUID/);
  assert.equal(serializeBuildingProject(a),initial);
});

test('inherited IFC geometry scope records deleted GUIDs without expanding to a full model',async()=>{
  const source=models[1],data=fs.readFileSync(new URL(reference.fixtures[1].filename,root)),api=new IfcAPI();await api.Init();
  try{
    const present=source.elements.find(e=>e.mesh).guid,absent='0000000000000000000000';
    const subset=await importIFCReference(data,{api,inheritedGeometryGuids:[absent,present]});
    assert.deepEqual(subset.geometryGuids,[present]);assert.equal(subset.elements.filter(e=>e.mesh).length,1);
    const empty=await importIFCReference(data,{api,inheritedGeometryGuids:[absent]});
    assert.deepEqual(empty.geometryGuids,[]);assert.ok(empty.elements.every(e=>!e.mesh));assert.equal(empty.elements.length,source.elements.length);
    await assert.rejects(importIFCReference(data,{api,geometryGuids:[absent]}),/GUID/);
  }finally{api.Dispose();}
});

test('index-only IFC keeps the source records through restoration and can later gain selected geometry',async()=>{
  const source=models[1],bytes=fs.readFileSync(new URL(reference.fixtures[1].filename,root)),api=new IfcAPI();await api.Init();
  try{
    const index=await importIFCReference(bytes,{api,indexOnly:true});
    assert.deepEqual(index.geometryGuids,[]);
    assert.deepEqual(index.elements.map(e=>[e.guid,e.properties,e.levelName]),source.elements.map(e=>[e.guid,e.properties,e.levelName]));
    assert.ok(index.elements.every(e=>!e.mesh));
    for(const options of [{indexOnly:'true'},{indexOnly:true,geometryGuids:[]},{indexOnly:true,inheritedGeometryGuids:[]}]){
      await assert.rejects(importIFCReference(bytes,{api,...options}),TypeError);
    }
    const initial=parseBuildingProject(serializeBuildingProject(importFederationReference(createBimDemoProject(),index)));
    const guid=source.elements.find(e=>e.mesh).guid;
    const selected=await importIFCReference(bytes,{api,geometryGuids:[guid]});
    const updated=importFederationReference(initial,selected);
    assert.equal(updated.bim.federation.models.length,1);
    assert.deepEqual(updated.bim.federation.models[0].geometryGuids,[guid]);
    assert.equal(updated.bim.federation.models[0].elements.filter(e=>e.mesh).length,1);
  }finally{api.Dispose();}
});
