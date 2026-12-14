import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
const [repo,dir]=process.argv.slice(2),{IfcAPI}=createRequire(path.join(repo,'package.json'))('web-ifc');
const review=JSON.parse(await fs.readFile(path.join(dir,'component-review.json')));
const api=new IfcAPI(),index=new Map(),counts={};await api.Init();
try{
 for(const src of review.sources.filter(d=>d.originalName.endsWith('.ifc'))){
  const model=api.OpenModel(new Uint8Array(await fs.readFile(path.join(dir,src.originalName))));
  try{
   const ids=api.GetLineIDsWithType(model,api.GetTypeCodeFromName('IFCPRODUCT'),true);
   assert.equal(ids.size(),review.ifcProductCounts[src.documentId]);counts[src.originalName]=ids.size();
   for(let i=0;i<ids.size();i++){
    const id=ids.get(i),entity=api.GetLine(model,id,false,false),g=entity.GlobalId?.value;
    if(!g)continue;const hits=index.get(g)??[];
    hits.push([src.documentId,id,api.GetNameFromTypeCode(entity.type).toUpperCase()]);index.set(g,hits);
   }
  }finally{api.CloseModel(model);}
 }
 for(const stage of Object.values(review.stages)){
   for(const row of stage.rows){
    assert.deepEqual(row.modelMatches.map(h=>[h.documentId,h.expressId,h.ifcClass.toUpperCase()]).sort(),[...(index.get(row.identifier)??[])].sort());
   }
 }
 const electrical=JSON.parse(await fs.readFile(path.join(dir,'electrical-received.json')));
 const [m]=electrical.bim.federation.models;
 const doc=review.sources.find(s=>s.sha256===m.sourceSHA256);
 assert.equal(m.elements.length,counts[doc.originalName]);
 for(const e of m.elements)assert.ok(index.get(e.guid).some(h=>h[0]===doc.documentId && h[1]===e.expressId && h[2]===e.ifcClass));
 const result={engine:'web-ifc 0.0.81',products:counts,checkedRows:review.stages.design.rows.length+review.stages.handover.rows.length,checkedElectricalProducts:m.elements.length};
 await fs.writeFile(path.join(dir,'independent-index.json'),JSON.stringify(result,null,2)+'\n');console.log(result);
}finally{api.Dispose();}
