/** Pure, replayed CAD admission into the existing production workspace. */
import {deliverReviewedFloors} from '../source-adapters/reviewed-floor-delivery.js';
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {normalizeDesignProduction} from '../design-production.js';
import {exportBIMIFC} from '../bim-exchange.js';
import {checkJSON,plain,clone,id,hashJSON,sha256,utf8,validTime,validateFileNames} from '../production-data.js';

const require=(condition,message)=>{if(!condition)throw new RangeError(message);};
const fields=(v,keys,label)=>{checkJSON(v);plain(v,keys,label);require(keys.every(k=>Object.hasOwn(v,k)),label+' missing fields');};
const bound=t=>t.projectKey!==null||t.objectIds.length||t.spaceIds.length||t.bindings.some(b=>b.source.kind==='project');
const dependencies=t=>[...t.dependsOn,...t.bindings.filter(b=>b.source.kind==='task').map(b=>b.source.id)];

/** The caller must retain the original inputs and the returned files in authorized storage.
 * Intake records are checked against actual bytes, not taken as proof of a signature.
 * No implicit rebinding, task execution, approval or persistent write occurs here. */
export async function previewReviewedFloorHandoff(workspace,{projectText,admissionText,admissionSHA256,inputs,bindings}){
 const before=normalizeDesignProduction(workspace);
 require(before.project!==null,'Current production model required; do not infer a seed model');
 fields(bindings,['intakeProjectId','admissionSourceId','floors','createdAt'],'Source bindings');
 const intakeProjectId=id(bindings.intakeProjectId),sourceBindings=clone(bindings),createdAt=validTime(sourceBindings.createdAt);
 require(typeof projectText==='string'&&typeof admissionText==='string','Exact project and admission text required');
 require(Array.isArray(inputs)&&Array.isArray(sourceBindings.floors)&&inputs.length===sourceBindings.floors.length&&inputs.length>0&&inputs.length<=20,'Explicit floor sources required');
 const frozen=inputs.map(input=>{require(input?.sourceBytes instanceof Uint8Array&&typeof input.reportText==='string','DXF bytes and review text required');return {sourceBytes:new Uint8Array(input.sourceBytes),reportText:input.reportText};});
 const model=normalizeBuildingProject(checkJSON(JSON.parse(projectText))),baseWorkspaceSHA256=await hashJSON(before),baseModelSHA256=await hashJSON(before.project);
 require(await hashJSON(model)===baseModelSHA256,'Project file is not the current workspace model');
 const records=new Map(before.sources.map(s=>[s.id,s]));
 async function source(sourceId,bytes){
  const s=records.get(id(sourceId));
  require(s&&['received','selected'].includes(s.status)&&s.intakeRef?.projectId===intakeProjectId,'Source is not an active record of the declared project intake');
  require(s.sha256===await sha256(bytes),'Intake source bytes do not match registered digest');
  return {sourceId:s.id,sha256:s.sha256,intakeRef:clone(s.intakeRef)};
 }
 const admission=await source(sourceBindings.admissionSourceId,admissionText);
 require(admission.sha256===admissionSHA256,'Admission digest mismatch');
 const floorSources=[];
 for(const [i,b] of sourceBindings.floors.entries()){
  fields(b,['dxfSourceId','reportSourceId'],'Floor source binding');
  floorSources.push({dxf:await source(b.dxfSourceId,frozen[i].sourceBytes),report:await source(b.reportSourceId,frozen[i].reportText)});
 }
 const delivered=await deliverReviewedFloors(projectText,admissionText,admissionSHA256,frozen);
 require(delivered.model.id===before.project.id&&delivered.model.revision===before.project.revision+1,'Admission did not create one revision of the same model');
 require(Number.isSafeInteger(before.revision+1),'Workspace revision overflow');
 const after=normalizeDesignProduction({...before,project:delivered.model,revision:before.revision+1});
 const nextKey=buildingProjectKey(after.project),staleTaskIds=after.tasks.filter(t=>bound(t)&&t.projectKey!==nextKey).map(t=>t.id),affected=new Set(staleTaskIds);
 let changed=true;while(changed){changed=false;for(const t of after.tasks)if(!affected.has(t.id)&&dependencies(t).some(x=>affected.has(x))){affected.add(t.id);changed=true;}}
 // The existing adapter uses wall-clock IFC metadata. Re-export the same model
 // with the explicit handoff timestamp, and bind the actual final file bytes.
 const native=delivered.files.filter(f=>f.name!=='source-map.json').map(f=>f.name==='model.ifc'?{...f,content:exportBIMIFC(after.project,{createdAt})}:f);
 const sourceMap={...delivered.manifest,ifcCreatedAt:createdAt,files:await Promise.all(native.map(async f=>({name:f.name,sha256:await sha256(f.content)})))};
 const files=[...native,{name:'source-map.json',content:JSON.stringify(sourceMap,null,2)+'\n'},{name:'production-workspace.json',content:JSON.stringify(after,null,2)+'\n'}];
 validateFileNames(files);
 const receipt={format:'tensorarchitect-reviewed-floor-production-handoff',schemaVersion:1,createdAt,projectId:after.project.id,baseWorkspaceSHA256,baseModelSHA256,baseModelRevision:before.project.revision,newWorkspaceSHA256:await hashJSON(after),newModelSHA256:await hashJSON(after.project),newModelRevision:after.project.revision,admission,floorSources,sourceMapSHA256:await sha256(files.find(f=>f.name==='source-map.json').content),admittedObjectIds:delivered.manifest.mapping.map(m=>m.objectId),staleTaskIds,affectedTaskIds:[...affected],retainedReviewIds:after.reviews.map(r=>r.id),files:await Promise.all(files.map(async f=>({name:f.name,sha256:await sha256(f.content),bytes:utf8.encode(f.content).length}))),engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
 const previewSHA256=await hashJSON(receipt);
 files.push({name:'production-handoff.json',content:JSON.stringify({...receipt,previewSHA256},null,2)+'\n'});
 validateFileNames(files);
 return {workspace:after,receipt,previewSHA256,files};
}

/** Replay from original bytes and the current workspace, never adopt a supplied preview model. */
export async function applyReviewedFloorHandoff(workspace,request,expectedPreviewSHA256){
 require(typeof expectedPreviewSHA256==='string'&&/^[a-f0-9]{64}$/.test(expectedPreviewSHA256),'Expected preview SHA256 required');
 const result=await previewReviewedFloorHandoff(workspace,request);
 require(result.previewSHA256===expectedPreviewSHA256,'Preview or current workspace changed; re-review required');
 return result;
}
