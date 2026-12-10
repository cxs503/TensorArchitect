/** Reconcile a local intake record and a candidate packet. File identity is
 * checked here; the original CAD semantics remain subject to engineering review. */
import {browserSHA256} from '../browser-ids.js';
import {runArchitecturalDesignTool} from '../architectural-design.js';
import {createProductionTask} from '../design-production.js';
import {checkJSON, clone, hashJSON} from '../production-data.js';

const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
async function intakeFile(intake, documentId, extension) {
 const doc = intake?.dossier?.documents.find(row=>row.id===documentId);
 const file = intake?.files.find(row=>row.documentId===documentId);
 if (!doc || !file || !doc.originalName.toLowerCase().endsWith(extension)) throw new Error('请选择本项目资料中已保存的 '+extension+' 原件。');
 const bytes = file.bytes;
 if (!(bytes instanceof Uint8Array) || bytes.byteLength!==doc.bytes || await browserSHA256(bytes)!==doc.sha256)
  throw new Error('原件字节与本项目登记资料不一致。');
 return {doc,bytes};
}

const unitMetres=new Map([[1,0.0254],[2,0.3048],[4,0.001],[5,0.01],[6,1]]);
const areaFactors=new Map([['m2',1],['cm2',0.0001],['mm2',0.000001],['ft2',0.09290304]]);
const areaUnits=new Map([['平方米','m2'],['㎡','m2'],['平方厘米','cm2'],['平方毫米','mm2'],['平方英尺','ft2']]);
function annotationArea(value,declaredUnit) {
 const match=/^(?:(?:面积|area|a)\s*[:：=]\s*)?([0-9]+(?:\.[0-9]+)?|\.[0-9]+)\s*((?:mm|cm|m|ft)(?:²|2)|平方米|平方厘米|平方毫米|平方英尺|㎡)?$/iu.exec(value?.trim());
 if(!match)return NaN;
 const printed=match[2]&&(areaUnits.get(match[2])??match[2].toLowerCase().replace('²','2'));
 if(declaredUnit&&printed&&declaredUnit!==printed)return NaN;
 return Number(match[1])*areaFactors.get(printed??declaredUnit);
}
function validateTaskEvidence(packet) {
 const {boundary,reviewEvidence:review,annotations}=packet,plane=boundary.projectionEvidence,units=boundary.unitEvidence;
 const level=review.levelElevationM;
 const onLevel=height=>Number.isFinite(height)&&Math.abs(height-level)<=1e-8;
 if(!Number.isFinite(level)||plane?.sourceSHA256!==packet.sourceSHA256||plane.reviewState!=='confirmed'||
    plane.unitEvidenceSHA256!==packet.unitEvidenceSHA256||!onLevel(plane.originMetres[2])||
    ![plane.uAxis[2],plane.vAxis[2]].every(z=>Number.isFinite(z)&&Math.abs(z)<=1e-10))
  throw new Error('楼层标高、原件或投影平面与审阅记录不符。');
 const effective=boundary.insunits===0?units?.insunits:boundary.insunits;
 if(boundary.insunits===0
    ?(!units||units.sourceSHA256!==packet.sourceSHA256||units.reviewState!=='confirmed'||!digest(packet.unitEvidenceSHA256))
    :(units!==null||packet.unitEvidenceSHA256!==null))
  throw new Error('图纸单位依据与 DXF 审阅记录不符。');
 if(!unitMetres.has(effective)||boundary.effectiveInsunits!==effective||boundary.metresPerUnit!==unitMetres.get(effective))
  throw new Error('图纸单位与米制换算不符。');
 for(const ann of [annotations?.roomLabel,annotations?.areaLabel]){
  if(!ann||!['TEXT','ATTRIB'].includes(ann.type)||ann.hiddenOrUnresolvedDisplay||ann.invisible||
     !onLevel(ann.anchorMetres?.[2])||!Number.isFinite(ann.projection?.anchorMetres?.signedDistanceMetres)||
     Math.abs(ann.projection.anchorMetres.signedDistanceMetres)>1e-8)
   throw new Error('名称或面积标注隐藏、缺失或不在指定楼层。');
 }
 if(!boundary.rings.every(r=>r.edges.every(e=>e.sourceWorldMetres.every(point=>onLevel(point[2])))))
  throw new Error('原图边界端点与指定楼层标高不符。');
 const area=annotationArea(annotations.areaLabel.text,review.areaUnit);
 if(!Number.isFinite(area)||area<=0||Math.abs(area-packet.taskInput.sourceFootprint.annotationAreaM2)>Math.max(1e-10,area*1e-12))
  throw new Error('任务面积标注与原文和声明单位不符。');
}

export async function readDxfFootprintReview(intake, sourceId, packetId) {
 if (!intake || !Number.isSafeInteger(intake.storageRevision)) throw new Error('请先保存本项目资料。');
 const source = await intakeFile(intake, sourceId, '.dxf');
 const report = await intakeFile(intake, packetId, '.json');
 if (report.bytes.length>16*1024*1024) throw new Error('审阅包超过当前专业工作区的 16 MiB 上限。原件仍在资料档案中。');
 const packet=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(report.bytes));
 checkJSON(packet);
 if(packet.format!=='tensorarchitect-dxf-footprint-review'||packet.schemaVersion!==1||packet.reviewStatus!=='pending'||packet.engineeringApproved!==false)
  throw new Error('需要原始 DXF 的待审轮廓包。');
 const boundary=packet.boundary;
 if(!boundary || packet.sourceSHA256!==source.doc.sha256 || boundary.sourceSHA256!==source.doc.sha256)
  throw new Error('审阅包与所选 DXF 原件的摘要不同。');
 if(!digest(packet.selectionSHA256)||packet.selectionSHA256!==boundary.selectionSHA256||
    !digest(packet.projectionEvidenceSHA256)||packet.projectionEvidenceSHA256!==boundary.projectionEvidenceSHA256||
    !digest(packet.reviewEvidenceSHA256)||packet.unitEvidenceSHA256!==boundary.unitEvidenceSHA256||
    (packet.unitEvidenceSHA256!==null&&!digest(packet.unitEvidenceSHA256))||
    packet.reviewEvidence?.sourceSHA256!==packet.sourceSHA256||packet.reviewEvidence.selectionSHA256!==packet.selectionSHA256||
    boundary.reviewStatus!=='pending'||boundary.candidateOnly!==true||boundary.engineeringApproved!==false)
  throw new Error('轮廓选择、单位或投影的来源记录不一致。');
 if(!Array.isArray(packet.issues)||!Array.isArray(boundary.selectionScope?.unselectedGeometry)||!Array.isArray(boundary.sourceOmissions)||
    !Number.isFinite(boundary.netAreaM2)||!(boundary.netAreaM2>0)||!(boundary.metresPerUnit>0))
  throw new Error('审阅包缺少面积、单位、未选图元或解析遗漏清单。');
 let input=null;
 if(packet.taskInput!==null) {
  input=clone(packet.taskInput);
  const f=input?.sourceFootprint;
  if(packet.issues.length||!f||f.reviewStatus!=='pending'||f.sourceId!==packet.sourceId||f.sourceSHA256!==source.doc.sha256||
     !same(f.profile,boundary.profile)||!same(f.holes,boundary.holes))
   throw new Error('待审任务与原件或所选轮廓不一致。');
  const evidence=packet.reviewEvidence, labels=packet.annotations;
  const handles=[...new Set(boundary.rings.flatMap(ring=>ring.edges.map(edge=>edge.handlePath.join('/'))))];
  if(input.units!=='m'||input.project!==null||input.roomData?.length!==0||input.openingData?.length!==0||
     input.basis?.source!==evidence.levelSource||f.id!==evidence.candidateId||f.levelId!==evidence.levelId||
     f.sourceId!==evidence.sourceId||f.name!==labels?.roomLabel?.text?.trim()||
     !same(f.boundaryHandles,handles)||!same(evidence.labelPath,labels?.roomLabel?.handlePath)||
     !same(evidence.areaPath,labels?.areaLabel?.handlePath)||!Array.isArray(evidence.labelPath)||!Array.isArray(evidence.areaPath)||
     !same(f.labelHandles,[evidence.labelPath.join('/')])||f.annotationHandle!==evidence.areaPath.join('/'))
   throw new Error('任务名称、楼层或图元路径与审阅记录不符。');
  validateTaskEvidence(packet);
  const verification=runArchitecturalDesignTool('architecture.schedules',input).results;
  const room=verification.rooms[0], measured=room.measuredAreaM2;
  if(verification.areaEligibleForProvisionalBinding||room.differenceM2===null||room.differenceM2>room.toleranceM2||
     !Number.isFinite(boundary.perimeterM)||Math.abs(room.perimeterM-boundary.perimeterM)>Math.max(1e-8,room.perimeterM*1e-10)||
     Math.abs(measured-boundary.netAreaM2)>Math.max(1e-8,Math.abs(measured)*1e-10))
   throw new Error('面积复算与候选记录不一致，无法建立待审任务。');
 }
 return {intakeId:intake.id, revision:intake.storageRevision, source:clone(source.doc), report:clone(report.doc), input,
  name:packet.annotations?.roomLabel?.text??null, levelId:packet.reviewEvidence?.levelId??null,
  netAreaM2:boundary.netAreaM2, metresPerUnit:boundary.metresPerUnit,
  unselected:boundary.selectionScope.unselectedGeometry, omissions:boundary.sourceOmissions, issues:packet.issues};
}

// Read the referenced originals on both sides of project ZIP generation.
export async function verifyCurrentIntakeSources(sources, projectId, intake) {
 for(const source of sources.filter(s=>s.intakeRef)){
  const ref=source.intakeRef;
  if(ref.projectId!==projectId||ref.intakeId!==intake?.id)
   throw new Error('项目资料关联已改变，请重新核对原件。');
  const doc=intake.dossier.documents.find(d=>d.id===ref.documentId);
  const file=intake.files.find(f=>f.documentId===ref.documentId);
  if(!doc||!file||doc.sha256!==source.sha256||doc.bytes!==file.bytes.byteLength||
     await browserSHA256(file.bytes)!==source.sha256)
   throw new Error('交付来源原件缺失或已变化，请返回资料页重新核对。');
 }
}

export function footprintReviewSummary(review) {
 const unavailable=value=>value??'待补';
 const issueText=review.issues.map(i=>String(i.message??i.code)).join('\n');
 return [
  '原图 '+review.source.originalName+' · 资料修订 '+review.revision,
  '报告中的楼层 '+unavailable(review.levelId)+' · 名称 '+unavailable(review.name),
  '平面净面积候选 '+review.netAreaM2+' m² · 每图纸单位 '+review.metresPerUnit+' m',
  '可解析但未选 '+review.unselected.length+' 项 · 解析遗漏 '+review.omissions.length+' 项',
  issueText, review.input?'可建立待审任务。面积标注和轮廓须由项目人员复核。':'原件及审阅包已保留，当前缺项见上。'
 ].filter(Boolean).join('\n');
}

/** Add without changing existing tasks, sources, approvals or active BIM. */
export async function stageFootprintReview(controller, {projectId,sourceId,packetId,intakeId,revision,readCurrent}) {
 const ticket=controller.beginReplacement();
 const assertCurrent=()=>{
  const state=controller.state();
  if(!controller.canReplace(ticket)||state.busy||state.exporting||state.invalidCount)throw new Error('专业工作区已变化，请先保存输入并重新核对资料。');
 };
 assertCurrent();
 const read=async()=>{
  const current=await readCurrent();
  if(current.projectId!==projectId||!current.intake||current.intake.id!==intakeId||current.intake.storageRevision!==revision)
   throw new Error('项目或资料版本已变化，请返回资料页重新核对。');
  const review=await readDxfFootprintReview(current.intake,sourceId,packetId); assertCurrent();
  return review;
 };
 const review=await read();
 if(!review.input)throw new Error('此资料仍有待补项，尚不能建立面积任务。');
 const taskId='dxf-review-'+(await hashJSON([projectId,intakeId,sourceId,packetId,review.source.sha256,review.report.sha256])).slice(0,32);
 const refs=await Promise.all([review.source,review.report].map(async(doc,index)=>({
  id:'intake-'+(await hashJSON([projectId,intakeId,doc.id,doc.sha256])).slice(0,32),name:doc.originalName,
  intakeRef:{projectId,intakeId,documentId:doc.id},
  format:index?'dxf-footprint-review':'dxf',version:String(revision),sha256:doc.sha256,status:'received',
  note:'项目资料 '+intakeId+'，文件 '+doc.id+'；'+(index?'待审轮廓包':'DXF 原件')
 })));
 const task=createProductionTask('architecture.schedules',{taskId});
 task.intakeSourceIds=refs.map(ref=>ref.id);
 task.bindings=[];
 task.input=clone(review.input);task.input.sourceFootprint.sourceId=refs[0].id;
 task.title=('DXF 待审面积 · '+task.input.sourceFootprint.name).slice(0,500);
 task.basis={status:'provisional',source:'项目资料 '+refs[0].id+'，待审轮廓包 '+refs[1].id+'，SHA-256 '+review.report.sha256};
 const fresh=await read();
 if(fresh.source.sha256!==review.source.sha256||fresh.report.sha256!==review.report.sha256)throw new Error('原件或审阅包在核对期间改变。');
 assertCurrent();
 const workspace=controller.state().workspace;
 for(const ref of refs){
  const existing=workspace.sources.find(s=>s.id===ref.id);
  if(existing&&(existing.sha256!==ref.sha256||existing.format!==ref.format||
    existing.intakeRef?.projectId!==projectId||existing.intakeRef?.intakeId!==intakeId||existing.intakeRef?.documentId!==ref.intakeRef.documentId||
    !['received','selected'].includes(existing.status)))throw new Error('同一来源记录已更改，请在资料来源区核对。');
 }
 const existing=workspace.tasks.find(t=>t.id===taskId);
 if(existing) {
  if(existing.toolId!==task.toolId||!same(existing.intakeSourceIds,task.intakeSourceIds)||existing.input?.sourceFootprint?.sourceId!==refs[0].id||
     !refs.every(ref=>workspace.sources.some(s=>s.id===ref.id)))throw new Error('已有任务的来源关联已更改，请在任务区核对。');
  return {taskId,added:false};
 }
 controller.edit(w=>{
  for(const ref of refs)if(!w.sources.some(s=>s.id===ref.id))w.sources.push(ref);
  w.tasks.push(task);
 });
 return {taskId,added:true};
}
