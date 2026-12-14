import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const [repo,dir]=process.argv.slice(2);
const {exportBIMBCF,importBIMBCF}=await import(pathToFileURL(path.join(repo,'dist/core/bim-exchange.js')));
const {federationObjectId}=await import(pathToFileURL(path.join(repo,'dist/core/bim-federation.js')));
const read=async name=>JSON.parse(await fs.readFile(path.join(dir,name),'utf8'));
const [review,p]=await Promise.all([read('component-review.json'),read('electrical-project.json')]);
const [m]=p.bim.federation.models;
const doc=review.sources.find(s=>s.sha256===m.sourceSHA256);assert.ok(doc);
const conflicts=review.stages.handover.rows.filter(row=>row.status==='class-conflict');
const elements=conflicts.map(row=>{
  const [match]=row.modelMatches;
  assert.equal(match.documentId,doc.documentId);
  const obj=m.elements.find(x=>x.expressId===match.expressId);
  assert.equal(obj.guid,row.identifier);assert.equal(obj.ifcClass,match.ifcClass.toUpperCase());assert.ok(obj.mesh);
  return obj;
});
assert.equal(elements.length,25);
const low=[Infinity,Infinity,Infinity],high=low.map(v=>-v);
for(const elem of elements)for(const [i,v] of elem.mesh.positions.entries()){
  low[i%3]=Math.min(low[i%3],v);high[i%3]=Math.max(high[i%3],v);
}
const center=low.map((v,i)=>(v+high[i])/2),span=Math.max(...low.map((v,i)=>high[i]-v),1);
const ids=elements.map(e=>federationObjectId(m.id,e.expressId));
const issue={id:'CLINIC-ELECTRICAL-CLASS',title:'核对电气清单中 25 个设备的 IFC 类别',
  description:'设计与移交工作簿的 Component 表将这 25 个对象记为 IfcFlowTerminal。同一原始 GUID 在所交电气 IFC 中均为 IfcBuildingElementProxy。请设备与模型负责人核实类别。详见项目资料中的 component-review.json。项目档案 '+review.projectId+'，资料版本 '+review.sourceRevision+'，电气 IFC SHA-256 '+m.sourceSHA256+'。',
  status:'open',priority:'normal',discipline:'electrical',elementIds:ids,
  viewpoint:{position:center.map((v,i)=>v+(i===1?-span:span)),direction:[-1,1,-1],up:[-1,1,2],scale:2*span}};
const bytes=exportBIMBCF(p,{author:'TensorArchitect source reconciliation',issues:[issue]});
const back=await importBIMBCF(bytes,p);assert.deepEqual(back.issues[0].elementIds,ids);assert.deepEqual(back.diagnostics,[]);
await fs.writeFile(path.join(dir,'electrical-class.bcfzip'),bytes);
