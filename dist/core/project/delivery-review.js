/** Read-only summary of a project-bound stage ZIP. Never execute an uploaded task or open its HTML. */
import {receiveStageDelivery, STAGE_ARCHIVE_MAX_BYTES} from '../project-delivery/stage-receipt.js';
import {readStageDeliveryJSON, readStageDeliveryMembers} from '../project-intake-archive.js';
import {ENGINEERING_DISCIPLINES} from '../engineering-delivery.js';
import {PRODUCTION_SCOPE_REQUIREMENTS, listProductionTools, normalizeDesignProduction} from '../design-production.js';
import {canonicalJSON, hashJSON, validTime} from '../production-data.js';

export {STAGE_ARCHIVE_MAX_BYTES};
const completed = new Set(['calculated', 'imported', 'prepared']);
const verified = new WeakSet();
const equal = (a,b) => canonicalJSON(a) === canonicalJSON(b);
function requireMatch(condition, message) {
  if (!condition) throw new Error(message);
}
// Old ordinary books carried the input digest only. Preserve that distinction.
export function verifyCalculationBookResult(html, expected) {
  const fields = [...html.matchAll(/<p>(本次)?成果 SHA-256：([^<]*)<\/p>/g)];
  if (!fields.length) return 'legacy-input-only';
  requireMatch(/^[a-f0-9]{64}$/.test(expected) &&
    new Set(fields.map(f => f[1] ?? '')).size === fields.length &&
    fields.every(f => f[2] === expected), '计算书标注的成果摘要不符或重复。');
  return 'matched-result-digest';
}

function immutable(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) immutable(item);
    Object.freeze(value);
  }
  return value;
}

function nextAction(row) {
  if (!row.required && !row.taskCount) return '本次未选该专业，按项目委托范围确认是否增补。';
  if (row.staleCount) return '核对模型及对象版本，重新绑定失效任务并重算。';
  if (row.correctionCount) return '修正计算或几何冲突，重算受影响的下游任务。';
  if (row.blockedCount) return '补齐输入与前置任务，解除阻断后重算。';
  if (row.changeRequestCount) return '逐条处理本版校审修改意见，再提交复核。';
  if (row.waitingExternalCount) return '取得外部求解结果，核对输入版本后回导。';
  if (row.staleReviewCount) return '将变更后的成果送交复核，历史意见只作追溯。';
  if (row.missingParameterCount) return '补录缺失参数及来源，重算关联任务。';
  if (row.missing.length) return '核对适用范围，优先补齐' + row.missing[0] + '。';
  if (row.disabledCount) return '核对停用任务是否仍在本次委托范围内。';
  if (row.provisionalCount) return '补齐暂定条件的来源和确认记录后重算。';
  return '按项目要求逐项核对专项范围，另行完成专业校审和独立接收。';
}

function disciplineSummary({id,label}, tasks, workspace, report, tools) {
  const required = workspace.requiredDisciplines.includes(id);
  const scope = PRODUCTION_SCOPE_REQUIREMENTS.find(r => r.discipline === id);
  const group = tasks.filter(t => t.discipline === id);
  const count = status => group.filter(t => t.status === status).length;
  const generated = group.filter(t => completed.has(t.status));
  const missingIds = required ? scope.tools.filter(tool => !generated.some(t => t.toolId === tool)) : [];
  const selected = report.coverage.find(c => c.id === id);
  requireMatch(required === Boolean(selected) && (!required || (
    selected.readyForConstruction === false && selected.taskCount === group.length &&
    selected.calculatedCount === count('calculated') && equal(selected.missingConfiguredTools, missingIds)
  )), label + '的专业范围与实际任务不符，请使用同版导出的交付包。');
  const params = workspace.parameters.filter(p => p.discipline === id);
  const provisional = params.filter(p => p.status === 'provisional');
  const provisionalTasks = generated.filter(t => t.provisional);
  const row = {
    id, label, required, taskCount:group.length, generatedCount:generated.length,
    drawingCount:group.reduce((n,t) => n + t.drawingCount, 0),
    calculationBookCount:group.filter(t => t.calculationBook).length,
    staleCount:count('stale'), blockedCount:count('blocked'), disabledCount:count('disabled'),
    correctionCount:count('requires-correction'), waitingExternalCount:count('awaiting-external'),
    staleReviewCount:group.reduce((n,t) => n + t.staleReviewCount, 0),
    changeRequestCount:group.reduce((n,t) => n + t.changeRequestCount, 0),
    missingParameterCount:params.filter(p => p.status === 'missing').length,
    provisionalCount:provisional.length + provisionalTasks.length,
    issues:report.issues.filter(i => i.discipline === id).map(issueText),
    missing:missingIds.map(key => tools.get(key)?.name ?? key),
    remainingScope:required ? [...scope.remaining] : [],
  };
  if (provisional.length) row.issues.push('参数待确认：' + provisional.map(p => p.label).join('、'));
  if (provisionalTasks.length) row.issues.push('成果依据暂定：' + provisionalTasks.map(t => t.title).join('、'));
  for (const t of group.filter(t => t.calculationBookResultBinding === 'legacy-input-only'))
    row.issues.push(t.id + ' · 历史计算书仅绑定输入摘要，未核对书内成果摘要；需要时重新出具。');
  for (const t of group.filter(t=>t.prerequisiteEvidence==='legacy-unbound'))
    row.issues.push(t.id+' · 历史成果未绑定仅声明的前置任务摘要，原校审意见不证明本次依赖一致；请按当前版本重算并复核。');
  if (row.staleReviewCount) row.issues.push(row.staleReviewCount + ' 条校审意见仅对应历史成果。');
  return {...row, nextAction:nextAction(row)};
}

const issueText = issue => (issue.taskId ? issue.taskId + ' · ' : '') + issue.message;
// Only use the report after the stage receiver has replayed its entire native production result.
function mixedMaintenanceFindings(task, receipt) {
  const r=task.result?.results?.report;
  requireMatch(receipt.nativeReplayVerified===true && r && r.projectId===receipt.projectId &&
    r.projectRevision===receipt.projectRevision && r.projectSHA256===receipt.projectSHA256 &&
    r.selectedScopeClear===receipt.selectedScopeClear && r.units==='m', '检修定位与已复算凭据不符：'+task.id);
  const metric=(kind,value)=>Number.isFinite(value)?{kind,valueM:value}:null;
  return {
    buildingId:r.location.buildingId, levelId:r.location.levelId, spaceId:r.location.spaceId??null,
    hostObjectId:r.location.objectId, zoneId:r.zone.id, requiredClearanceM:r.zone.requiredClearanceM,
    selectedCount:r.selectedCount, reviewedCount:r.reviewedCount, modeledSameLevelCount:r.modeledSameLevelCount,
    findings:[...r.checks.map(c=>({objectId:c.objectId,scope:'reviewed',kind:c.kernel,status:c.status,
      metric:c.kernel==='circular'?metric('conservative-capsule-margin',c.evidence.capsule?.marginM):
        metric('separating-axis-projection-gap',c.evidence.clearanceRelation?.maxSignedProjectionGapM),missing:[]})),
      ...r.unreviewed.map(c=>({objectId:c.objectId,scope:'unreviewed',kind:c.kernel??c.category??null,status:c.reason,metric:null,missing:c.missing??[]})),
      ...r.unselectedModeledObjects.map(c=>({objectId:c.objectId,scope:'unselected',kind:c.category,status:c.reason,metric:null,missing:[]}))],
    liveWorkspaceVerified:false, engineeringApproved:false,
  };
}

// The receiver has replayed the full native result, including the finish subtotal.
// Strip only model pins; keep the declared measurement, pricing and coordination scope.
async function mixedMaintenanceFinishCost(task, receipt) {
  const u=task.result.results.upstream, options=structuredClone(task.input.finishOptions);
  requireMatch(receipt.nativeReplayVerified===true && u.projectId===receipt.projectId &&
    u.projectRevision===receipt.projectRevision && u.projectSHA256===receipt.projectSHA256,
    '装修计价与原生复算凭据不符：'+task.id);
  delete options.expectedProjectSHA256; delete options.expectedRevision;
  const rooms=options.pairs.flatMap(p=>p.rooms), currencies=new Set(rooms.map(r=>r.currency));
  const levels=rooms.map(r=>({spaceId:r.spaceId,levelId:task.input.project.bim.authoring.rooms.find(o=>o.id===r.spaceId)?.levelId??null}));
  for(const room of rooms){delete room.expectedProjectSHA256;delete room.expectedRevision;}
  requireMatch(currencies.size===1 && typeof rooms[0]?.currency==='string' && rooms[0].currency &&
    levels.every(r=>r.levelId!==null) && Number.isFinite(u.knownSubtotal) &&
    (u.coordinatedSelectedFinishTotal===null||Number.isFinite(u.coordinatedSelectedFinishTotal)),
    '装修计价币种、范围或金额不符：'+task.id);
  return {modelId:receipt.projectId,modelRevision:receipt.projectRevision,modelSHA256:receipt.projectSHA256,
    currency:rooms[0].currency,conditionsSHA256:await hashJSON({finishOptions:options,routes:task.input.routes,terminals:task.input.terminals,levels}),
    knownSubtotal:u.knownSubtotal,coordinatedTotal:u.coordinatedSelectedFinishTotal,
    wholeProjectBudget:null,engineeringApproved:false};
}
function finishCostChanges(previous,current){
  const old=new Map(previous.tasks.filter(t=>t.finishCost).map(t=>[t.id,t.finishCost]));
  const next=new Map(current.tasks.filter(t=>t.finishCost).map(t=>[t.id,t.finishCost]));
  return [...new Set([...old.keys(),...next.keys()])].sort().map(taskId=>{
    const before=old.get(taskId)??null,after=next.get(taskId)??null;
    const reasons=[];
    if(!before||!after) reasons.push('missing-native-receipt');
    if(!previous.modelIncluded||!current.modelIncluded||!previous.modelDocumentId||!current.modelDocumentId)
      reasons.push('missing-model');
    else if(previous.modelDocumentId!==current.modelDocumentId) reasons.push('different-model-document');
    if(before&&after){
      if(before.modelId!==after.modelId) reasons.push('different-model-identity');
      if(before.modelRevision>after.modelRevision) reasons.push('reversed-model-revision');
      else if(before.modelRevision===after.modelRevision&&before.modelSHA256!==after.modelSHA256)
        reasons.push('conflicting-model-revision');
      if(before.currency!==after.currency) reasons.push('different-currency');
      if(before.conditionsSHA256!==after.conditionsSHA256) reasons.push('different-conditions');
    }
    const comparable=reasons.length===0;
    return {taskId,before,after,comparable,reasons,knownSubtotalDelta:comparable?after.knownSubtotal-before.knownSubtotal:null,
      coordinatedTotalDelta:comparable&&before.coordinatedTotal!==null&&after.coordinatedTotal!==null?after.coordinatedTotal-before.coordinatedTotal:null,
      wholeProjectBudgetDelta:null,engineeringApproved:false};
  });
}

async function summarizeTasks(workspace, report, index, receipt, tools, members) {
  const decoder = new TextDecoder('utf-8', {fatal:true});
  const requests = new Map(workspace.tasks.map(t => [t.id,t]));
  const outputs = new Map(report.tasks.map(t => [t.id,t]));
  const entries = new Map(index.tasks.map(t => [t.id,t]));
  const tasks = [];
  for (const file of receipt.tasks) {
    const {id, toolId, status, inputSHA256, resultSHA256} = file;
    const request = requests.get(id), task = outputs.get(id), entry = entries.get(id);
    const {discipline} = tools.get(toolId);
    const generated = completed.has(status);
    const linked = request.projectKey !== null || request.objectIds.length || request.spaceIds.length ||
      request.bindings.some(b => b.source.kind === 'project');
    const stale = request.enabled && linked && (!report.projectKey || request.projectKey !== report.projectKey);
    const hasOutput = generated || status === 'requires-correction' || status === 'awaiting-external';
    requireMatch(task.title === request.title && entry.title === request.title && task.discipline === discipline &&
      hasOutput === Boolean(resultSHA256) && (hasOutput || ['blocked','disabled','stale'].includes(status)) &&
      (status === 'disabled') === !request.enabled && (status === 'stale') === stale &&
      entry.resultUse === (generated ? 'stage-result' : 'diagnostic-or-pending'), '任务状态、范围或版本不符：' + id);
    const reviews = receipt.reviews.filter(r => r.taskId === id);
    tasks.push({
      id, title:request.title, discipline, toolId, status, inputSHA256, resultSHA256,
      prerequisiteEvidence:file.prerequisiteEvidence,
      ...(file.mixedMaintenanceReceipt ? {mixedMaintenanceReceipt:file.mixedMaintenanceReceipt,
        mixedMaintenanceFindings:mixedMaintenanceFindings(task,file.mixedMaintenanceReceipt),
        finishCost:await mixedMaintenanceFinishCost(task,file.mixedMaintenanceReceipt)} : {}),
      requestSHA256:await hashJSON(request), generated, provisional:request.basis.status === 'provisional',
      dependencyIds:[...new Set([...request.dependsOn, ...request.bindings.filter(b => b.source.kind === 'task').map(b => b.source.id)])].sort(),
      calculationBook:file.calculationBook?.name ?? null, drawingCount:file.drawings.length,
      calculationBookResultBinding:file.calculationBook ? verifyCalculationBookResult(
        decoder.decode(members.get(file.calculationBook.name)), resultSHA256) : null,
      staleReviewCount:reviews.filter(r => r.status === 'stale-record').length,
      changeRequestCount:reviews.filter(r => r.status === 'current-record' && r.decision === 'changes-requested').length,
    });
  }
  return tasks;
}

// The receiver has reconstructed the register from actual task outputs and drawings.
// Preserve family identity and selected scope; a missing/unselected family is not deletion.
function drawingFamilyRows(index,receipt) {
  if(!receipt.drawingRegister?.reconstructed)return null;
  const register=index.drawingRegister;
  const rows=register.disciplines.flatMap(d=>d.deliverables.map(f=>({
    discipline:d.id,id:f.id,label:f.label??f.id,status:f.status,
    tasks:f.taskIds.map(id=>{
      const t=d.tasks.find(t=>t.id===id);
      requireMatch(t?.use==='current','图纸类别的当前任务凭据不符：'+id);
      return {id,inputSHA256:t.inputSHA256,resultSHA256:t.resultSHA256,drawingIds:t.drawings.map(x=>x.id).sort()};
    }).sort((a,b)=>a.id.localeCompare(b.id))
  })));
  requireMatch(rows.length===receipt.drawingRegister.deliverableCount&&
    new Set(rows.map(r=>JSON.stringify([r.discipline,r.id]))).size===rows.length,'图纸类别身份或数量不符。');
  return rows;
}
function drawingFamilyComparison(previous,current) {
  const a=previous.drawingFamilies,b=current.drawingFamilies;
  if(!a&&!b)return null;
  const refusal=reason=>({comparable:false,reason,rows:[],engineeringApproved:false});
  if(!a||!b)return refusal('missing-register');
  if(!previous.modelIncluded||!current.modelIncluded||!previous.modelDocumentId||!current.modelDocumentId)return refusal('missing-model');
  if(previous.modelDocumentId!==current.modelDocumentId)return refusal('different-model-document');
  if(previous.modelRevision>current.modelRevision)return refusal('reversed-model-revision');
  if(previous.modelRevision===current.modelRevision&&previous.modelSHA256!==current.modelSHA256)return refusal('conflicting-model-revision');
  const key=r=>JSON.stringify([r.discipline,r.id]);
  const old=new Map(a.map(r=>[key(r),r])),next=new Map(b.map(r=>[key(r),r]));
  const rows=[...new Set([...old.keys(),...next.keys()])].sort().map(id=>{
    const before=old.get(id)??null,after=next.get(id)??null;
    return {discipline:(after??before).discipline,id:(after??before).id,label:(after??before).label,
      change:!before?'scope-only-after':!after?'scope-only-before':equal(before,after)?'unchanged':'changed',before,after};
  });
  return {comparable:true,reason:null,rows,engineeringApproved:false};
}

/** expectedSHA256 is optional and must come from a separate channel to establish an archive match. */
export async function reviewProductionDelivery(input, {expectedSHA256 = '', expectedProjectId = null} = {}) {
  requireMatch(input instanceof Uint8Array && input.length >= 22 && input.length <= STAGE_ARCHIVE_MAX_BYTES,
    '请选择不超过 128 MiB 的原始阶段交付 ZIP。');
  // Both the existing receipt verifier and the summary must inspect exactly the same bytes.
  const bytes = new Uint8Array(input);
  const receipt = await receiveStageDelivery(bytes, {expectedSHA256});
  requireMatch(expectedProjectId === null || expectedProjectId === receipt.project.id, '交付包不属于指定工程项目。');
  const members = await readStageDeliveryMembers(bytes);
  const read = path => readStageDeliveryJSON(members.get(path), path);
  const workspace = normalizeDesignProduction(read('design-production.json'));
  const manifest = read('manifest.json'), report = read('production-report.json'), index = read('delivery-index.json');
  requireMatch(validTime(report.createdAt) === report.createdAt && manifest.createdAt === report.createdAt &&
    index.createdAt === report.createdAt && workspace.revision === report.revision &&
    await hashJSON(workspace) === receipt.production.workspaceSHA256, '生产记录、清单与冻结输入版本不符。');
  requireMatch(equal(manifest.summary,report.summary) && report.summary.professionalSignoff === false &&
    report.summary.readyForConstruction === false && index.cad.conversionPerformed === false, '阶段包出现不一致的签审或转换声明。');
  requireMatch(equal(report.issues,index.issues) && equal(report.coverage,index.coverage) &&
    report.coverage.length === workspace.requiredDisciplines.length, '专业范围或问题清单与报告不符。');
  const tools = new Map(listProductionTools().map(t => [t.id,t]));
  const tasks = await summarizeTasks(workspace,report,index,receipt,tools,members);
  const disciplines = ENGINEERING_DISCIPLINES.map(d => disciplineSummary(d,tasks,workspace,report,tools));
  const issues = report.issues.filter(i => !i.discipline).map(issueText);
  if (!receipt.model?.included) issues.push('本包未交付来源模型，无法核对模型内容。');
  for (const d of disciplines) for (const msg of d.issues) issues.push(d.label + ' · ' + msg);
  // The native receiver has already replayed every room-coordination file byte for byte.
  // Extract the actual responsible role and missing field without changing issued archive schemas.
  const roomActionItems = receipt.roomCoordination ? (() => {
    const r=receipt.roomCoordination, m=read('room-coordination/mechanical.json');
    requireMatch(r.reconstructed===true && m.association?.projectId===r.projectId &&
      m.association.revision===r.projectRevision && m.association.projectSHA256===r.projectSHA256 &&
      m.association.inputSHA256===r.mechanicalInputSHA256 && m.rooms.length===r.rooms.length,
      '房间补件与复算凭据不符。');
    const key=x=>JSON.stringify([x.levelId,x.spaceId]);
    const rows=new Map(m.rooms.map(x=>[key(x),x]));
    requireMatch(rows.size===m.rooms.length, '房间补件身份重复。');
    return r.rooms.map(x=>{
      const row=rows.get(key(x));
      requireMatch(row?.dependencySHA256===x.mechanicalDependencySHA256 &&
        Array.isArray(row.issues) && row.issues.length===x.mechanicalIssueCount, '房间补件与依赖凭据不符。');
      return {levelId:x.levelId,spaceId:x.spaceId,issues:row.issues};
    });
  })() : null;
  // These rows come only from a stage whose complete mapped-pipe supplement was replayed by the receiver.
  const mappedPipeBudget = receipt.mappedPipeStage ? (() => {
    const r=receipt.mappedPipeStage,b=read('mapped-pipe-stage/budget.json');
    requireMatch(r.reconstructed===true && workspace.project && Array.isArray(b.lines) && b.lines.length===r.mappedCount &&
      new Set(b.lines.map(v=>v.objectId)).size===b.lines.length && b.lines.filter(v=>v.amount===null).length===r.unpricedCount &&
      r.totalCost===null && r.engineeringApproved===false, '管段量价与复算凭据不符。');
    return {modelId:workspace.project.id,modelRevision:workspace.project.revision,modelSHA256:r.projectSHA256,
      kind:r.kind??'hydronic',scope:r.scope,currency:r.currency,knownSubtotal:r.knownCost,wholeProjectBudget:null,
      lines:b.lines.map(v=>Object.fromEntries(['objectId','objectSHA256','systemId','lengthM','quantityM','unitRate','amount','status','priceSource','priceDate'].map(k=>[k,v[k]??null]))),
      engineeringApproved:false};
  })() : null;
  const review = immutable({
    format:'tensorarchitect-delivery-review', schemaVersion:1,
    projectId:receipt.project.id, projectName:receipt.project.name, revision:receipt.production.revision,
    productionSHA256:receipt.production.sha256, workspaceSHA256:receipt.production.workspaceSHA256,
    modelSHA256:receipt.model?.sha256 ?? null, modelRevision:receipt.model?.revision ?? null,
    modelDocumentId:receipt.model?.documentId ?? null, modelIncluded:receipt.model?.included ?? false,
    archiveSHA256:receipt.archiveSHA256, verification:receipt.verification, createdAt:report.createdAt,
    fileCount:receipt.memberCount, drawingCount:receipt.drawingCount,
    wholeBuilding:receipt.wholeBuilding, drawingRegister:receipt.drawingRegister,
    drawingFamilies:drawingFamilyRows(index,receipt),
    ...(receipt.roomCoordination?{roomCoordination:receipt.roomCoordination,roomActionItems}:{}),
    ...(mappedPipeBudget?{mappedPipeBudget}:{}),
    calculationBookCount:tasks.filter(t => t.calculationBook).length,
    staleReviewCount:receipt.reviews.filter(r => r.status === 'stale-record').length,
    changeRequestCount:tasks.reduce((n,t) => n + t.changeRequestCount, 0),
    tasks, reviews:receipt.reviews, disciplines, issues, engineeringApproved:false, regulatoryComplianceChecked:false,
    professionalSignoff:false, independentAcceptance:false, readyForConstruction:false,
  });
  verified.add(review);
  return review;
}

/** Only a replay-verified current room issue may create a read-only selection ticket. */
export function roomActionLocator(review,levelId,spaceId,issue) {
  const r=review?.roomCoordination;
  const room=r?.rooms.filter(x=>x.levelId===levelId&&x.spaceId===spaceId)??[];
  const actions=review?.roomActionItems?.filter(x=>x.levelId===levelId&&x.spaceId===spaceId)??[];
  requireMatch(verified.has(review)&&review.modelIncluded&&r?.reconstructed===true&&room.length===1&&actions.length===1&&
    actions[0].issues.some(x=>equal(x,issue))&&
    (issue.objectId===spaceId||room[0].apertures.some(a=>a.openingId===issue.objectId)),
    '房间补件无可定位的同版对象凭据，请在专业任务中核对条件。');
  return {projectId:review.projectId,documentId:review.modelDocumentId,revision:review.modelRevision,sha256:review.modelSHA256,
    modelId:r.projectId,modelRevision:r.projectRevision,modelHash:r.projectSHA256,levelId,objectId:issue.objectId};
}

// Compare verified room evidence by stable floor/space identity, never by list position.
// Receipt absence is not object deletion; evidence equality is not permission to reuse.
function roomEvidenceComparison(previous,current) {
  const a=previous.roomCoordination, b=current.roomCoordination;
  if(!a&&!b)return null;
  const reasons=[];
  if(!a?.reconstructed||!b?.reconstructed)reasons.push('missing-room-receipt');
  if(!previous.modelIncluded||!current.modelIncluded||!previous.modelDocumentId||!current.modelDocumentId)
    reasons.push('missing-model');
  else if(previous.modelDocumentId!==current.modelDocumentId)reasons.push('different-model-document');
  if(a&&b){
    if(a.projectId!==b.projectId)reasons.push('different-model-identity');
    if(a.projectRevision>b.projectRevision||previous.modelRevision>current.modelRevision)reasons.push('reversed-model-revision');
    if(a.projectRevision===b.projectRevision&&a.projectSHA256!==b.projectSHA256||
      previous.modelRevision===current.modelRevision&&previous.modelSHA256!==current.modelSHA256)
      reasons.push('conflicting-model-revision');
  }
  const key=r=>JSON.stringify([r.levelId,r.spaceId]);
  const before=new Map((a?.rooms??[]).map(r=>[key(r),r])),after=new Map((b?.rooms??[]).map(r=>[key(r),r]));
  if(before.size!==(a?.rooms?.length??0)||after.size!==(b?.rooms?.length??0))reasons.push('ambiguous-room-identity');
  if(reasons.length)return {comparable:false,reasons,rooms:[],engineeringApproved:false};
  const oldIssues=new Map(previous.roomActionItems.map(r=>[key(r),r.issues]));
  const newIssues=new Map(current.roomActionItems.map(r=>[key(r),r.issues]));
  const rooms=[...new Set([...before.keys(),...after.keys()])].sort().map(id=>{
    const x=before.get(id)??null,y=after.get(id)??null;
    const fields=x&&y?[...new Set([...Object.keys(x),...Object.keys(y)])].sort().filter(k=>
      !Object.hasOwn(x,k)||!Object.hasOwn(y,k)||!equal(x[k],y[k])):[];
    const beforeIssues=oldIssues.get(id)??null,afterIssues=newIssues.get(id)??null;
    if(x&&y&&!equal(beforeIssues,afterIssues))fields.push('mechanicalIssues');
    return {levelId:(y??x).levelId,spaceId:(y??x).spaceId,
      change:!x?'receipt-only-after':!y?'receipt-only-before':fields.length?'changed':'unchanged',
      changedFields:fields.sort(),before:x,after:y,beforeIssues,afterIssues};
  });
  return {comparable:true,reasons,rooms,engineeringApproved:false};
}

// Quantity is comparable only for the same mapped pipe scope and model ancestry;
// pricing additionally requires identical explicit rate, source/date and known-price coverage.
function mappedPipeComparison(previous,current) {
  const a=previous.mappedPipeBudget,b=current.mappedPipeBudget;
  if(!a&&!b)return null;
  const reasons=[];
  if(!a||!b)reasons.push('missing-pipe-receipt');
  if(!previous.modelIncluded||!current.modelIncluded||!previous.modelDocumentId||!current.modelDocumentId)reasons.push('missing-model');
  else if(previous.modelDocumentId!==current.modelDocumentId)reasons.push('different-model-document');
  if(a&&b){
    if(a.modelId!==b.modelId)reasons.push('different-model-identity');
    if(a.modelRevision>b.modelRevision||previous.modelRevision>current.modelRevision)reasons.push('reversed-model-revision');
    if((a.modelRevision===b.modelRevision&&a.modelSHA256!==b.modelSHA256)||(previous.modelRevision===current.modelRevision&&previous.modelSHA256!==current.modelSHA256))reasons.push('conflicting-model-revision');
    if(a.kind!==b.kind||a.scope!==b.scope)reasons.push('different-pipe-scope');
    if(a.currency!==b.currency)reasons.push('different-currency');
  }
  const out={before:a??null,after:b??null,comparable:false,reasons,rows:[],knownSubtotalDelta:null,wholeProjectBudgetDelta:null,engineeringApproved:false};
  if(reasons.length)return out;
  const old=new Map(a.lines.map(v=>[v.objectId,v])),next=new Map(b.lines.map(v=>[v.objectId,v]));
  const finite=Number.isFinite,delta=(x,y)=>finite(x)&&finite(y)?y-x:null;
  out.rows=[...new Set([...old.keys(),...next.keys()])].sort().map(objectId=>{
    const x=old.get(objectId)??null,y=next.get(objectId)??null,why=[];
    if(!x||!y)why.push('different-object-coverage');
    else if(x.systemId!==y.systemId)why.push('different-system');
    const quantityDeltaM=why.length?null:delta(x.quantityM,y.quantityM);
    if(x&&y){
      if(['unitRate','priceSource','priceDate'].some(k=>x[k]!==y[k]))why.push('different-price-basis');
      if(x.status!==y.status||finite(x.amount)!==finite(y.amount)||finite(x.quantityM)!==finite(y.quantityM))why.push('different-known-coverage');
    }
    const amountDelta=why.length?null:delta(x.amount,y.amount);
    return {objectId,before:x,after:y,change:!x?'receipt-only-after':!y?'receipt-only-before':equal(x,y)?'unchanged':'changed',reasons:why,quantityDeltaM,amountDelta};
  });
  reasons.push(...new Set(out.rows.flatMap(r=>r.reasons)));
  out.comparable=reasons.length===0;
  if(out.comparable)out.knownSubtotalDelta=delta(a.knownSubtotal,b.knownSubtotal);
  return out;
}

/** A changed export timestamp alone is not a design change. Include request digests for blocked tasks with null results. */
export function compareDeliveryReviews(previous,current) {
  requireMatch(verified.has(previous) && verified.has(current), '请先核验两份原始阶段交付 ZIP。');
  requireMatch(previous.projectId === current.projectId, '不能比较不同工程项目的阶段包。');
  requireMatch(previous.revision <= current.revision, '新版生产修订号早于基准版，请核对两包顺序。');
  requireMatch(previous.revision !== current.revision || previous.productionSHA256 === current.productionSHA256 &&
    previous.workspaceSHA256 === current.workspaceSHA256, '同一生产修订号对应不同输入，无法确认版本关系。');
  const before = new Map(previous.tasks.map(t => [t.id,t]));
  const after = new Map(current.tasks.map(t => [t.id,t]));
  const added = [], changed = [], unchanged = [];
  const removed = previous.tasks.filter(t => !after.has(t.id)).map(t => t.id);
  for (const task of current.tasks) {
    const old = before.get(task.id);
    if (!old) added.push(task.id);
    else if (['requestSHA256','inputSHA256','resultSHA256','status'].some(key => task[key] !== old[key])) changed.push(task.id);
    else unchanged.push(task.id);
  }
  // Trace declared edges in each verified snapshot separately; a union could create paths that never existed.
  // An equal endpoint digest does not establish that a dependent task was unaffected or safely reusable.
  const roots = new Set([...added, ...removed, ...changed]);
  const impacts = new Map();
  for (const snapshot of [previous, current]) {
    const downstream = new Map();
    for (const task of snapshot.tasks) for (const dependency of task.dependencyIds) {
      if (!downstream.has(dependency)) downstream.set(dependency, []);
      downstream.get(dependency).push(task.id);
    }
    for (const root of roots) {
      const seen = new Set([root]), pending = [root];
      for (let i = 0; i < pending.length; i++) for (const id of downstream.get(pending[i]) ?? []) {
        if (seen.has(id)) continue;
        seen.add(id); pending.push(id);
        if (!after.has(id)) continue;
        if (!impacts.has(id)) impacts.set(id, new Set());
        impacts.get(id).add(root);
      }
    }
  }
  const unchangedIds = new Set(unchanged);
  const dependencyImpacts = current.tasks.filter(t => impacts.has(t.id)).map(t => ({
    taskId:t.id, upstreamChangedIds:[...impacts.get(t.id)].sort(), digestUnchanged:unchangedIds.has(t.id),
  }));
  // Review IDs describe records, not a professional resolution workflow. Preserve both
  // versions so that removal, editing and result invalidation are never confused.
  const oldReviews = new Map(previous.reviews.map(row=>[row.id,row]));
  const newReviews = new Map(current.reviews.map(row=>[row.id,row]));
  const reviewChanges = [];
  for (const id of [...new Set([...oldReviews.keys(),...newReviews.keys()])].sort()) {
    const previous = oldReviews.get(id) ?? null, current = newReviews.get(id) ?? null;
    if (equal(previous,current)) continue;
    let change = previous === null ? 'added' : current === null ? 'removed' : 'record-changed';
    if (previous && current) {
      const {status:oldStatus,...oldRecord} = previous, {status:newStatus,...newRecord} = current;
      if (oldStatus !== newStatus && equal(oldRecord,newRecord)) change = 'status-changed';
    }
    reviewChanges.push({id,change,previous,current});
  }
  const finishChanges=finishCostChanges(previous,current);
  const roomEvidence=roomEvidenceComparison(previous,current);
  const pipeComparison=mappedPipeComparison(previous,current);
  const drawingFamilyDiff=drawingFamilyComparison(previous,current);
  return {
    ...(finishChanges.length?{finishCostChanges:finishChanges}:{}),
    ...(roomEvidence?{roomEvidenceComparison:roomEvidence}:{}),
    ...(pipeComparison?{mappedPipeComparison:pipeComparison}:{}),
    ...(drawingFamilyDiff?{drawingFamilyComparison:drawingFamilyDiff}:{}),
    projectId:current.projectId, fromRevision:previous.revision, toRevision:current.revision,
    modelChanged:['modelSHA256','modelDocumentId','modelIncluded'].some(key => previous[key] !== current[key]),
    ...(previous.wholeBuilding || current.wholeBuilding ? {wholeBuildingChange:
      !previous.wholeBuilding ? 'added' : !current.wholeBuilding ? 'removed' :
      previous.wholeBuilding.reportSHA256===current.wholeBuilding.reportSHA256 ? 'unchanged' : 'changed'} : {}),
    ...(previous.roomCoordination || current.roomCoordination ? {roomCoordinationChange:
      !previous.roomCoordination ? 'receipt-only-after' : !current.roomCoordination ? 'receipt-only-before' :
      equal(previous.roomCoordination,current.roomCoordination) ? 'unchanged' : 'changed'} : {}),
    added, removed, changed, unchanged, dependencyImpacts, reviewChanges,
  };
}
