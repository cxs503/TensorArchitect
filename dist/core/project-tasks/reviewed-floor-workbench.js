/** Local reviewed-floor admission; original files are read from the selected project's intake. */
import {previewReviewedFloorHandoff,applyReviewedFloorHandoff} from './reviewed-floor-handoff.js';
import {verifyCurrentIntakeSources} from './dxf-footprint-review.js';
import {normalizeBuildingProject} from '../building-project.js';
import {createDesignArchive} from '../bim-exchange.js';
import {checkJSON,clone,hashJSON,sha256,utf8,PRODUCTION_MAX_BYTES} from '../production-data.js';
const need=(ok,message)=>{if(!ok)throw new Error(message);};
const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
export function createReviewedFloorWorkbench(controller,{readSelection,readCurrent,persist=null}){
 let pending=null;
 const cancel=()=>{pending=null;controller.beginReplacement();};
 const guard=(ticket,selected)=>{
  const s=controller.state(),now=readSelection();
  need(controller.canReplace(ticket)&&!s.busy&&!s.exporting&&!s.invalidCount&&now.projectId===selected.projectId&&now.buildingDocumentId===selected.buildingDocumentId,'工程、模型或生产输入已变化，请重新预览。');return s;
 };
 async function resolve(ticket,selected,projectText,bindings){
  const s=guard(ticket,selected),{intake,buildingRecord:r,expected=null}=await readCurrent(selected.projectId);guard(ticket,selected);
  need(intake&&r&&(!selected.buildingDocumentId||r.id===selected.buildingDocumentId)&&bindings.intakeProjectId===selected.projectId,'当前项目的原件或关联模型缺失。');
  const saved=normalizeBuildingProject(r.project),serialized=JSON.stringify(saved);
  need(r.bytes===utf8.encode(serialized).length&&r.sha256===await sha256(serialized)&&await hashJSON(saved)===await hashJSON(s.workspace.project),'当前生产模型与已保存 BIM 不一致。');
  need(Array.isArray(bindings.floors)&&bindings.floors.length>0&&bindings.floors.length<=20,'楼层来源数量无效。');
  const ids=[bindings.admissionSourceId,...bindings.floors.flatMap(f=>[f.dxfSourceId,f.reportSourceId])],sources=[...new Set(ids)].map(id=>s.workspace.sources.find(x=>x.id===id));
  need(sources.every(x=>x?.intakeRef),'请先登记全部原件、审核报告和准入文件来源。');
  await verifyCurrentIntakeSources(sources,selected.projectId,intake);guard(ticket,selected);
  const bytes=id=>new Uint8Array(intake.files.find(f=>f.documentId===sources.find(x=>x.id===id).intakeRef.documentId).bytes);
  const admissionText=decoder.decode(bytes(bindings.admissionSourceId));
  const inputs=bindings.floors.map(f=>({sourceBytes:bytes(f.dxfSourceId),reportText:decoder.decode(bytes(f.reportSourceId))}));
  if(persist)need(expected&&expected.buildingId===r.id&&expected.buildingRevision===r.revision&&expected.buildingSHA256===r.sha256&&expected.buildingBytes===r.bytes,'已保存工程基线不完整。');
  const identity=await hashJSON([selected,r.id,r.revision,r.sha256,intake.id,intake.storageRevision,expected]);guard(ticket,selected);
  return {identity,expected,request:{projectText,bindings,admissionText,admissionSHA256:await sha256(admissionText),inputs}};
 }
 async function preview(projectText,bindingsText){
  pending=null;const ticket=controller.beginReplacement(),selected=clone(readSelection());
  need(selected.projectId&&typeof projectText==='string'&&typeof bindingsText==='string'&&utf8.encode(projectText).length<=PRODUCTION_MAX_BYTES&&utf8.encode(bindingsText).length<=PRODUCTION_MAX_BYTES,'请选择当前工程及有界的原始模型和绑定 JSON。');
  const bindings=checkJSON(JSON.parse(bindingsText)),first=await resolve(ticket,selected,projectText,bindings);
  const result=await previewReviewedFloorHandoff(guard(ticket,selected).workspace,first.request);
  const fresh=await resolve(ticket,selected,projectText,bindings);need(first.identity===fresh.identity,'原件档案或已保存模型已变化。');guard(ticket,selected);
  pending={ticket,selected,projectText,bindings,identity:first.identity,sha:result.previewSHA256};
  return {previewSHA256:result.previewSHA256,receipt:clone(result.receipt)};
 }
 async function apply(expected){
  const p=pending;pending=null;need(p&&p.sha===expected,'请先确认当前完整预览摘要。');
  const first=await resolve(p.ticket,p.selected,p.projectText,p.bindings);need(first.identity===p.identity,'原件档案或已保存模型已变化。');
  const before=guard(p.ticket,p.selected).workspace,result=await applyReviewedFloorHandoff(before,first.request,p.sha),archive=createDesignArchive(result.files);
  const fresh=await resolve(p.ticket,p.selected,p.projectText,p.bindings);need(fresh.identity===p.identity,'原件档案或已保存模型已变化。');
  const s=guard(p.ticket,p.selected);
  let saved=null;
  if(persist){
   saved=await persist(p.selected.projectId,{expected:fresh.expected,before,after:result.workspace,receipt:result.receipt,previewSHA256:p.sha,synthetic:s.synthetic},()=>guard(p.ticket,p.selected));
   try{guard(p.ticket,p.selected);}catch{return {discarded:true,saved,receipt:result.receipt,previewSHA256:p.sha,archive};}
  }
  controller.load(result.workspace,{isSynthetic:s.synthetic});
  return {discarded:false,saved,receipt:result.receipt,previewSHA256:p.sha,archive};
 }
 return {preview,apply,cancel};
}
