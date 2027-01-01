/** Supplement to the stage receiver: trace registered families to current model
 * references, actual task sheets/tables and review records. Not design approval. */
import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {receiveStageDelivery} from '../../dist/core/project-delivery/stage-receipt.js';
import {readStageDeliveryMembers,readStageDeliveryJSON} from '../../dist/core/project-intake-archive.js';
import {listBimObjects} from '../../dist/core/bim-model.js';
const requireMatch=(ok,msg)=>{if(!ok)throw new Error(msg);};
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export async function receiveStageObjectLinksWithReceipt(bytes,pin){
  requireMatch(pin&&hex(pin.archiveSHA256)&&hex(pin.modelSHA256)&&hex(pin.workspaceSHA256)&&typeof pin.projectId==='string'&&pin.projectId,'Independent current project/model/workspace/archive pins required');
  bytes=new Uint8Array(bytes);
  const receipt=await receiveStageDelivery(bytes,{expectedSHA256:pin.archiveSHA256});
  requireMatch(receipt.project.id===pin.projectId&&receipt.model?.included&&receipt.model.sha256===pin.modelSHA256&&receipt.production.workspaceSHA256===pin.workspaceSHA256&&receipt.drawingRegister?.reconstructed,'Current model/workspace or register mismatch');
  const members=await readStageDeliveryMembers(bytes),read=name=>readStageDeliveryJSON(members.get(name),name);
  const index=read('delivery-index.json'), workspace=read('design-production.json'), sheets=read('drawing-index.json');
  const objects=new Map(listBimObjects(workspace.project).map(o=>[o.id,{id:o.id,category:o.category,levelId:o.levelId}]));
  const requests=new Map(workspace.tasks.map(t=>[t.id,t])),jobs=new Map(index.tasks.map(t=>[t.id,t])),pages=new Map(sheets.map(s=>[s.id,s]));
  const projections=read('bim-and-coordination/discipline-drawing-index.json').sheets;
  const models=index.models.filter(m=>m.role==='source-model-coordination');
  const assigned=new Set();
  const families=index.drawingRegister.disciplines.flatMap(group=>group.deliverables.map(family=>{
    const tasks=family.taskIds.map(id=>{
      assigned.add(id);
      const task=jobs.get(id),request=requests.get(id),row=group.tasks.find(t=>t.id===id);
      requireMatch(task&&request&&row?.use==='current','Unlinked family task '+id);
      const refs=[...new Set([...request.objectIds,...request.spaceIds])];
      requireMatch(refs.every(id=>objects.has(id)),'Missing current model object '+id);
      const drawings=task.drawings.map(d=>({id:d.id,dxf:d.dxf,svg:d.svg,sourceReferences:pages.get(d.id).sourceReferences}));
      return {id,inputSHA256:task.inputSHA256,resultSHA256:task.resultSHA256,basis:row.basis,
        scope:refs.length?'explicit-task-references':'whole-model-input-not-object-proof',objects:refs.map(id=>objects.get(id)),
        tables:task.tables.map(t=>({id:t.id,file:t.name,sha256:t.sha256})),drawings,calculationBook:task.calculationBook,
        reviews:receipt.reviews.filter(r=>r.taskId===id)};
    });
    return {id:family.id,discipline:group.id,status:family.status,tasks};
  }));
  // Projection references are independent of family credit. Never infer task
  // geometry coverage from object ID text or promote a reference drawing.
  const referenceSheets=projections.map(p=>({id:p.id,discipline:p.discipline,levelId:p.levelId,dxf:'bim-and-coordination/'+p.dxf,
    objects:p.objectIds.map(id=>({id,modelObject:objects.get(id)??null}))}));
  const uncreditedTasks=[...index.drawingRegister.disciplines.flatMap(g=>g.tasks),...index.drawingRegister.otherTasks].filter(t=>!assigned.has(t.id)).map(t=>{
    const request=requests.get(t.id);
    return {id:t.id,toolId:t.toolId,use:t.use,status:t.status,objects:[...new Set([...request.objectIds,...request.spaceIds])].map(id=>({id,modelObject:objects.get(id)??null})),drawings:t.drawings,modelspace:t.modelspace};
  });
  const objectLinks={format:'tensorarchitect-stage-object-receipt',schemaVersion:1,archiveSHA256:pin.archiveSHA256,projectId:pin.projectId,modelSHA256:pin.modelSHA256,workspaceSHA256:pin.workspaceSHA256,families,referenceSheets,models,uncreditedTasks,
    summary:{families:families.length,missing:families.filter(f=>f.status==='missing').length,referenceOnly:families.filter(f=>f.status==='reference-only').length,
      explicitTaskFamilies:families.filter(f=>f.tasks.some(t=>t.scope==='explicit-task-references')).length,
      modelOnlyFamilies:families.filter(f=>f.tasks.length&&!f.tasks.some(t=>t.scope==='explicit-task-references')).length},
    engineeringApproved:false,professionalReceipt:false,readyForConstruction:false};
  return {receipt,members,objectLinks};
}
export async function receiveStageObjectLinks(bytes,pin){
  return (await receiveStageObjectLinksWithReceipt(bytes,pin)).objectLinks;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [archive,pin,out]=process.argv.slice(2);
  if(!archive||!pin||!out)throw new Error('Usage: node stage-object-receipt.mjs archive.zip current-pin.json receipt.json');
  const result=await receiveStageObjectLinks(new Uint8Array(await readFile(archive)),JSON.parse(await readFile(pin,'utf8')));
  await writeFile(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(result.summary));
}
