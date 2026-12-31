/** Read a frozen delivery without executing any received file or changing a project. */
import {readStageDeliveryMembers, readStageDeliveryJSON, STAGE_ARCHIVE_MAX_BYTES} from '../project-intake-archive.js';
import {canonicalJSON, hashJSON, sha256, taskInputSHA256, declaredPrerequisiteEvidence, unboundPrerequisiteIds, utf8, validateFileNames, csv, json, clone, readPath, writePath} from '../production-data.js';
import {MIXED_MAINTENANCE_TOOL,receiveMixedMaintenanceProductionEvidence} from '../project-tasks/mixed-maintenance-production.js';
import {buildingDrawingFileId} from '../building-drawings.js';
import {verifyWholeBuildingAttachment} from './whole-building.js';
import {buildDrawingRegister} from './drawing-register.js';
import {productionDeliveryModels, validateProductionBaseline} from './production-baseline.js';
import {missingAndReviewCSV} from './production-reviews.js';
import {createProductionCadBatches} from '../production-cad-batches.js';
import {convertProductionBinding,validateProductionConversion} from '../production-unit-conversion.js';

export {STAGE_ARCHIVE_MAX_BYTES};
const digestPattern = /^[0-9a-f]{64}$/;
const catalogFiles = new Set(['delivery-index.json', 'delivery-index.html']);
const same = (actual, expected) => canonicalJSON(actual) === canonicalJSON(expected);
function requireMatch(condition, message) {
  if (!condition) throw new Error(message);
}
function uniqueRows(rows, field, label) {
  requireMatch(Array.isArray(rows), label + '缺失。');
  const result = new Map();
  for (const row of rows) {
    const key = row?.[field];
    requireMatch(typeof key === 'string' && key && !result.has(key), label + '标识缺失或重复。');
    result.set(key, row);
  }
  return result;
}

async function checkFiles(members, manifest, index) {
  const files = uniqueRows(manifest.files, 'name', '交付文件清单');
  validateFileNames(manifest.files);
  requireMatch(files.size === members.size - 1 && !files.has('manifest.json'), '清单没有覆盖实际文件。');
  for (const [name, row] of files) {
    const bytes = members.get(name);
    requireMatch(bytes && bytes.length === row.bytes && await sha256(bytes) === row.sha256, '文件长度或 SHA-256 不符：' + name);
  }
  const indexed = uniqueRows(index.files, 'name', '阶段目录');
  requireMatch([...catalogFiles].every(name => files.has(name)) && indexed.size === files.size - catalogFiles.size, '阶段目录文件数与清单不符。');
  for (const [name, row] of files) {
    if (!catalogFiles.has(name)) requireMatch(same(row, indexed.get(name)), '阶段目录与实际文件不符：' + name);
  }
  return files;
}

const decoder = new TextDecoder('utf-8', {fatal:true});
const entities = {'&quot;':'"', '&#39;':"'", '&lt;':'<', '&gt;':'>', '&amp;':'&'};
function checkSheetFiles(sheet, members) {
  const svg = decoder.decode(members.get(sheet.svg));
  const metadata = /<metadata>([^<]*)<\/metadata>/.exec(svg);
  requireMatch(metadata, 'SVG 缺少图纸版本记录：' + sheet.id);
  const rawMetadata = metadata[1].replace(/&(?:quot|#39|lt|gt|amp);/g, token => entities[token]);
  const actual = readStageDeliveryJSON(utf8.encode(rawMetadata), sheet.svg);
  const {dxf, svg:svgName, primitiveCount, ...sheetMetadata} = sheet;
  requireMatch(same(actual, sheetMetadata), 'SVG 与图纸目录不符：' + svgName);
  const dxfText = decoder.decode(members.get(dxf)).replaceAll('\r\n', '\n');
  requireMatch(dxfText.includes('\n1\n输入 ' + sheet.sourceInputSHA256.slice(0,20) + '\n'), 'DXF 图签与输入版本不符：' + dxf);
}

// Derive all task quantity/table evidence from the already hash-checked result.
// A repacked archive must not promote a different CSV or table directory by
// merely updating the outer file hashes. Historical formatting is unchanged.
async function checkTaskTables(task, item, stem, files, read) {
  const expected = [], indexed = [], paths = new Set();
  const resultUse = ['calculated','prepared','imported'].includes(task.status) ? 'stage-result' : 'diagnostic-or-pending';
  for (const table of task.result?.tables ?? []) {
    const filename = 'tables/' + buildingDrawingFileId(table.id) + '.csv', name = stem + '/' + filename;
    const content = utf8.encode(csv([table.columns.map(c => c.label + (c.unit ? ' / ' + c.unit : '')),
      ...table.rows.map(row => table.columns.map(c => typeof row[c.key] === 'object' && row[c.key] !== null ? JSON.stringify(row[c.key]) : row[c.key]))]));
    const row = files.get(name);
    requireMatch(!paths.has(name) && row?.mime === 'text/csv' && row.bytes === content.length && row.sha256 === await sha256(content), '任务量表与计算结果不符：' + name);
    paths.add(name);
    expected.push({id:table.id,title:table.title,file:filename,rowCount:table.rows.length,columns:table.columns,
      drawingPolicy:table.drawingPolicy ?? 'sheet',drawingReason:table.drawingReason ?? null});
    indexed.push({id:table.id,title:table.title,rowCount:table.rows.length,...row,resultUse});
  }
  const manifest = task.result === null ? null : stem + '/tables-index.json';
  if (manifest) {
    const row = files.get(manifest), content = utf8.encode(json(expected));
    requireMatch(row?.mime === 'application/json' && row.bytes === content.length && row.sha256 === await sha256(content) && same(read(manifest),expected), '任务量表清单与计算结果不符：' + task.id);
  } else requireMatch(!files.has(stem + '/tables-index.json'), '未计算任务包含任务量表清单：' + task.id);
  requireMatch(item.tablesManifest === manifest && same(item.tables,indexed) && item.resultUse === resultUse, '任务量表目录与计算结果不符：' + task.id);
  for (const name of files.keys()) if (name.startsWith(stem + '/tables/')) {
    requireMatch(paths.has(name), '存在未关联计算结果的任务量表：' + name);
  }
}

// Derive explicit binding evidence from the frozen request, not the received
// execution rows. This is input lineage verification, not a solver replay.
function verifyFrozenBindings(workspace, request, task, parameters, executed) {
  const resolved=clone(request.input), used=[], upstream=[];
  requireMatch(request.enabled, '已停用任务包含执行输入：'+request.id);
  for(const b of request.bindings){
    if(b.source.kind==='project'){
      requireMatch(workspace.project!==null && request.projectKey && b.targetPath.join('.')==='project' && b.targetUnit==='project' && b.conversion===undefined, '模型绑定不符：'+request.id);
      writePath(resolved,b.targetPath,workspace.project);
    }else if(b.source.kind==='parameter'){
      const p=parameters.get(b.source.id);
      requireMatch(p && p.status!=='missing' && p.value!==null, '参数绑定缺失：'+request.id);
      writePath(resolved,b.targetPath,convertProductionBinding(p.value,p.unit,b.targetUnit,b.conversion));
      used.push({id:p.id,status:p.status,source:p.source,unit:p.unit,...(b.conversion?{targetUnit:b.targetUnit,conversion:clone(validateProductionConversion(p.unit,b.targetUnit,b.conversion))}:{})});
    }else{
      requireMatch(b.source.kind==='task', '未知任务绑定：'+request.id);
      const up=executed.get(b.source.id), external=up?.status==='awaiting-external'&&request.toolId==='structure.external.import'&&b.source.path.join('.')==='results.task';
      requireMatch(up && (['calculated','prepared','imported'].includes(up.status)||external) && digestPattern.test(up.resultSHA256??''), '上游绑定成果不可用：'+request.id);
      const v=readPath(up.result,b.source.path);
      requireMatch(v.found && v.value!==null, '上游绑定结果路径缺失：'+request.id);
      writePath(resolved,b.targetPath,convertProductionBinding(v.value,b.source.unit,b.targetUnit,b.conversion));
      upstream.push({taskId:up.id,resultSHA256:up.resultSHA256,path:b.source.path,unit:b.source.unit,unitCompatibility:b.conversion?'tool-result-path-verified-explicit-conversion':'tool-result-path-verified-no-conversion',...(b.conversion?{targetUnit:b.targetUnit,conversion:clone(validateProductionConversion(b.source.unit,b.targetUnit,b.conversion))}:{})});
    }
  }
  requireMatch(same(task.usedParameters,used), '任务参数绑定证据与冻结登记不符：'+request.id);
  requireMatch(same(task.upstream.filter(row=>row.dependencyKind!=='prerequisite'),upstream), '任务上游绑定证据与冻结成果不符：'+request.id);
  requireMatch(same(task.input,resolved), '任务解析输入与冻结绑定不符：'+request.id);
  return used.map(p=>parameters.get(p.id));
}

async function checkTasks(workspace, report, index, sheets, files, members, read) {
  const indexed = uniqueRows(index.tasks, 'id', '任务目录');
  const requested = uniqueRows(workspace.tasks, 'id', '生产任务');
  const executed = uniqueRows(report.tasks, 'id', '执行报告');
  const remainingSheets = uniqueRows(sheets, 'id', '生产图目录');
  requireMatch(requested.size === indexed.size && executed.size === indexed.size, '任务数量不一致。');
  const parameters = uniqueRows(workspace.parameters, 'id', '参数表');
  const tasks = [];
  for (const [id, item] of indexed) {
    const request = requested.get(id);
    const stem = 'tasks/' + buildingDrawingFileId(id);
    requireMatch(request && item.execution === stem + '/execution.json', '任务与执行文件不符：' + id);
    const task = read(item.execution);
    requireMatch(task.id === id && task.toolId === request.toolId && same(task, executed.get(id)), '执行文件与生产报告不符：' + id);
    for (const key of ['toolId','discipline','status','inputSHA256','resultSHA256']) {
      requireMatch(task[key] === item[key], '任务目录版本不符：' + id + ' / ' + key);
    }
    requireMatch(Array.isArray(task.upstream), '前置任务证据缺失：' + id);
    const prerequisiteRows=task.upstream.filter(row=>row.dependencyKind==='prerequisite');
    const prerequisiteIds=unboundPrerequisiteIds(request);
    let prerequisiteEvidence=task.input===null?'not-executed':'not-required';
    if(report.dependencyEvidenceVersion===1){
      const expected=task.input===null?[]:declaredPrerequisiteEvidence(request,executed);
      requireMatch(same(prerequisiteRows,expected),'前置任务证据与当前上游成果不符：'+id);
      if(expected.length)prerequisiteEvidence='verified';
    }else{
      requireMatch(!prerequisiteRows.length,'前置任务证据版本缺失：'+id);
      if(task.input!==null&&prerequisiteIds.length)prerequisiteEvidence='legacy-unbound';
    }
    if (task.input !== null) {
      const records = verifyFrozenBindings(workspace, request, task, parameters, executed);
      const footprint = task.toolId === 'architecture.schedules' ? task.input.sourceFootprint : null;
      const history = task.toolId === 'interiors.finish-material-variation.bim' ? task.input.history : null;
      const historySource = history && workspace.sources.find(s => s.id === history.sourceId);
      const source = footprint && workspace.sources.find(s => s.id === footprint.sourceId);
      requireMatch(!footprint || source?.sha256 === footprint.sourceSHA256, '平面来源不符：' + id);
      const projectKey = request.projectKey !== null || request.objectIds.length || request.spaceIds.length ||
        request.bindings.some(b => b.source.kind === 'project') ? report.projectKey : null;
      requireMatch(same(task.basis, request.basis) && await taskInputSHA256(request, task, records, projectKey, source, historySource) === task.inputSHA256 &&
        same(read(stem + '/resolved-input.json'), task.input), '任务输入记录不符：' + id);
    } else requireMatch(task.inputSHA256 === null, '空输入仍登记摘要：' + id);
    if (task.result === null) {
      requireMatch(task.resultSHA256 === null && item.calculationBook === null && !item.drawings.length, '缺少结果的任务有计算书或图纸登记：' + id);
    } else {
      requireMatch(digestPattern.test(task.inputSHA256) && await hashJSON({inputSHA256:task.inputSHA256, result:task.result}) === task.resultSHA256, '计算结果与输入版本不符：' + id);
      requireMatch(item.calculationBook === stem + '/calculation-book.html' && files.has(item.calculationBook), '计算书与任务不符：' + id);
      requireMatch(decoder.decode(members.get(item.calculationBook)).includes('<p>输入 SHA-256：' + task.inputSHA256 + '</p>'), '计算书标注的输入不符：' + id);
    }
    await checkTaskTables(task, item, stem, files, read);
    if(task.toolId==='interiors.finishes'&&task.result!==null&&task.input?.horizontalFinish?.geometryMode==='authored-polygon'){
      const {runProductionTool}=await import('../production-tools.js');
      const selections=task.input.horizontalFinish.selections;
      requireMatch(same(task.input.project,workspace.project)&&request.projectKey===report.projectKey&&request.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')&&request.spaceIds.length===1&&selections?.length===1&&selections[0]?.spaceId===request.spaceIds[0],'装修成果模型及房间绑定不符：'+id);
      const replay=await runProductionTool(task.toolId,task.input);
      requireMatch(same(replay,task.result)&&task.status===replay.status,'装修成果复算不符：'+id);
    }
    if(task.toolId==='plumbing.room-mep-coverage.bim'){
      const prefix=stem+'/room-mep-service/',received=[...files.values()].filter(f=>f.name.startsWith(prefix));
      if(task.result===null){requireMatch(!received.length,'未执行房间机电任务包含专业文件：'+id);}
      else{
        const {runRoomMepProductionTool,roomMepRefs}=await import('../project-tasks/room-mep-production.js');
        const refs=roomMepRefs(task.input),sameIds=(a,b)=>a.length===b.length&&new Set(a).size===a.length&&a.every(x=>b.includes(x));
        requireMatch(same(task.input.project,workspace.project)&&sameIds(refs.spaceIds,request.spaceIds)&&sameIds(refs.objectIds,request.objectIds),'房间机电模型绑定不符：'+id);
        const replay=await runRoomMepProductionTool(task.toolId,task.input),expected=replay.results.serviceFiles;
        requireMatch(same(replay,task.result)&&task.status===replay.status,'房间机电成果复算不符，旧版须重新出具：'+id);
        requireMatch(received.length===expected.length,'房间机电专业文件覆盖不符：'+id);
        for(const f of expected){const row=files.get(prefix+f.name);requireMatch(row?.mime===f.mime&&row.sha256===f.sha256&&row.bytes===utf8.encode(f.content).length,'房间机电专业文件复算不符：'+f.name);}
      }
    }
    let mixedMaintenanceReceipt=null;
    if(task.toolId===MIXED_MAINTENANCE_TOOL){
      const prefix=stem+'/maintenance-review/';
      const received=[...files.values()].filter(f=>f.name.startsWith(prefix));
      if(task.result===null){requireMatch(!received.length,'未执行检修任务包含原生校核文件：'+id);}
      else{
        const declared=task.result.results.reviewFiles;
        requireMatch(Array.isArray(declared)&&declared.length===received.length&&received.length<=(task.input?.includeOrthographicViews===true?605:4),'检修任务文件覆盖不符：'+id);
        const actual=received.map(f=>({name:f.name.slice(prefix.length),mime:f.mime,content:decoder.decode(members.get(f.name)),sha256:f.sha256}));
        const byName=new Map(actual.map(f=>[f.name,f]));
        requireMatch(declared.every(f=>same(f,byName.get(f.name))),'检修任务原生文件与执行记录不符：'+id);
        const native=await receiveMixedMaintenanceProductionEvidence(task.input,actual);
        requireMatch(same(native.report,task.result.results.report),'检修任务报告与原生复算不符：'+id);
        requireMatch(same(native.productionResult,task.result),'检修任务完整生产成果与原生复算不符：'+id);
        requireMatch(task.status===(native.report.selectedScopeClear?'calculated':'requires-correction'),'检修任务状态与原生复算不符：'+id);
        mixedMaintenanceReceipt={...native.receipt,receiptSHA256:native.receiptSHA256,inputScope:'frozen-delivery-task',liveWorkspaceVerified:false};
      }
    }
    if(task.toolId==='plumbing.mapped-hydronic-pipe-budget.bim'&&task.result!==null){
      const {runMappedPipeProductionTool,mappedPipeObjectIds,mappedPipeSpaceIds}=await import('./mapped-pipe-stage.js');
      const refs=mappedPipeObjectIds(task.input),spaces=mappedPipeSpaceIds(task.input);
      requireMatch(request.enabled&&request.projectKey===report.projectKey&&request.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')&&refs.length>0&&new Set(refs).size===refs.length&&refs.length===request.objectIds.length&&refs.every(x=>request.objectIds.includes(x))&&spaces.length===request.spaceIds.length&&new Set(spaces).size===spaces.length&&spaces.every(x=>request.spaceIds.includes(x)),'Mapped pipe production object binding mismatch');
      requireMatch(same(task.input.project,workspace.project),'Mapped pipe production model mismatch');
      requireMatch(same(await runMappedPipeProductionTool(task.toolId,task.input),task.result)&&task.status===task.result.status,'Mapped pipe production replay mismatch');
    }
    const drawingFiles = [];
    for (const drawing of item.drawings) {
      const sheet = remainingSheets.get(drawing.id);
      requireMatch(sheet && sheet.taskId === buildingDrawingFileId(id) && sheet.discipline === task.discipline &&
        sheet.sourceInputSHA256 === task.inputSHA256 && sheet.dxf === drawing.dxf && sheet.svg === drawing.svg &&
        files.has(sheet.dxf) && files.has(sheet.svg), '图纸与所算任务版本不符：' + drawing.id);
      checkSheetFiles(sheet, members);
      remainingSheets.delete(drawing.id);
      drawingFiles.push({id:drawing.id, dxf:files.get(sheet.dxf), svg:files.get(sheet.svg)});
    }
    tasks.push({id, toolId:task.toolId, status:task.status, inputSHA256:task.inputSHA256, resultSHA256:task.resultSHA256,
      calculationBook:item.calculationBook === null ? null : files.get(item.calculationBook), drawings:drawingFiles, prerequisiteEvidence,...(mixedMaintenanceReceipt?{mixedMaintenanceReceipt}:{})});
  }
  requireMatch(!remainingSheets.size, '有图纸未对应到实际任务。');
  return tasks;
}

// A self-consistent outer manifest alone cannot establish that a native-CAD
// transport batch contains the same drawing revision as the received sheets.
async function checkCadTransport(sheets, members, files, manifest, index, report, read) {
  const sourceFiles = [...members].filter(([name]) => name === 'drawing-index.json' ||
    (name.startsWith('drawings/') && /\.(dxf|svg)$/i.test(name))).map(([name,content]) => ({name,content}));
  const rebuilt = await createProductionCadBatches({files:sourceFiles,drawingIndex:sheets,
    workspaceSHA256:report.workspaceSHA256,projectKey:report.projectKey,createdAt:report.createdAt});
  const expected = new Set(['cad-batches/index.json','cad-batches/issues.json',...rebuilt.files.map(f=>f.name)]);
  requireMatch([...files.keys()].filter(name=>name.startsWith('cad-batches/')).length === expected.size &&
    [...expected].every(name=>files.has(name)), 'CAD 分包文件覆盖与本版图纸不符。');
  requireMatch(same(read('cad-batches/index.json'),rebuilt.index) && same(read('cad-batches/issues.json'),rebuilt.issues) &&
    manifest.cadBatchCount === rebuilt.index.batchCount && manifest.unconvertibleDrawingCount === rebuilt.index.unconvertibleDrawingCount &&
    index.cad.batchCount === rebuilt.index.batchCount && index.cad.conversionPerformed === false &&
    index.cad.status === 'dxf-packaged-dwg-conversion-not-performed', 'CAD 分包目录或不可转换项与本版图纸不符。');
  for(const file of rebuilt.files){
    const actual=files.get(file.name);
    requireMatch(actual.mime===file.mime && actual.bytes===file.content.length && actual.sha256===await sha256(file.content),
      'CAD 分包字节与本版图纸不符：'+file.name);
  }
  return {reconstructed:true,batchCount:rebuilt.index.batchCount,packagedDrawingCount:rebuilt.index.packagedDrawingCount,
    unconvertibleDrawingCount:rebuilt.index.unconvertibleDrawingCount,conversionPerformed:false,nativeInspectionPerformed:false};
}

// Replay the frozen supplement, not the original source intake or a live project.
async function verifyRoomCoordination(workspace,report,files,read){
  const prefix='room-coordination/';
  const received=[...files.keys()].filter(name=>name.startsWith(prefix));
  if(!received.length)return null;
  const request=read(prefix+'request.json');
  const task=report.tasks.find(t=>t.id===request.scheduleTaskId);
  requireMatch(task?.toolId==='architecture.schedules'&&task.status==='calculated','Room coordination: missing calculated schedule');
  const {runProductionTool}=await import('../production-tools.js');
  requireMatch(same(await runProductionTool(task.toolId,task.input),task.result),'Room coordination: schedule replay mismatch');
  const {addRoomCoordination}=await import('../project-tasks/room-opening-coordination.js');
  const expected=new Map();
  const binding=await addRoomCoordination(workspace,report,request,(name,content,mime='application/json')=>{
    expected.set(name,{content:utf8.encode(content),mime});
  },workspace.project?.bim?.authoring?.openings??[]);
  requireMatch(received.length===expected.size,'Room coordination: file coverage mismatch');
  for(const [name,{content,mime}] of expected){
    const row=files.get(name);
    requireMatch(row&&row.mime===mime&&row.bytes===content.length&&row.sha256===await sha256(content),'Room coordination: replay file mismatch '+name);
  }
  return {...binding,reconstructed:true,fileCount:expected.size,sourceIntakeVerified:false,liveWorkspaceVerified:false};
}

export async function receiveStageDelivery(input, {expectedSHA256 = ''} = {}) {
  requireMatch(input instanceof Uint8Array && input.length >= 22 && input.length <= STAGE_ARCHIVE_MAX_BYTES, '请选择不超过 128 MiB 的原始阶段交付 ZIP。');
  const expected = expectedSHA256.trim().toLowerCase();
  requireMatch(!expected || digestPattern.test(expected), '发布方 SHA-256 须为 64 位十六进制。');
  const bytes = new Uint8Array(input);
  const archiveSHA256 = await sha256(bytes);
  requireMatch(!expected || archiveSHA256 === expected, '收到的 ZIP 与发布方提供的 SHA-256 不符。');
  const members = await readStageDeliveryMembers(bytes);
  const read = name => {
    requireMatch(members.has(name), '交付包缺少 ' + name);
    return readStageDeliveryJSON(members.get(name), name);
  };
  const manifest = read('manifest.json');
  requireMatch(manifest.format === 'tensorarchitect-production-delivery' && manifest.schemaVersion === 1 &&
    manifest.projectBaseline?.path === 'project-baseline.json' && manifest.deliveryIndex === 'delivery-index.json', '需要含冻结项目基线的原始阶段交付包。');
  const index = read(manifest.deliveryIndex);
  requireMatch(index.format === 'tensorarchitect-project-stage-delivery-index' && index.schemaVersion === 1 && index.scope === 'stage-delivery', '阶段目录格式无效。');
  const files = await checkFiles(members, manifest, index);
  const workspace = read('design-production.json'), baseline = read('project-baseline.json'), report = read('production-report.json');
  await validateProductionBaseline(workspace, baseline);
  const baselineSHA256 = files.get('project-baseline.json').sha256;
  requireMatch(index.baselineFile === 'project-baseline.json' && index.baselineSHA256 === baselineSHA256 &&
    manifest.projectBaseline.sha256 === baselineSHA256 && manifest.projectBaseline.projectId === baseline.project.id &&
    manifest.projectBaseline.productionRevision === baseline.production.revision, '发布清单与实际冻结基线不符。');
  for (const key of ['project','model','production']) requireMatch(same(index[key], baseline[key]), '阶段目录和冻结版本不符：' + key);
  const projectKey = baseline.model?.included ? baseline.model.projectKey : null;
  requireMatch(report.projectKey === projectKey && manifest.projectKey === projectKey, '冻结模型与执行报告的项目键不一致。');
  requireMatch(report.format === 'tensorarchitect-design-production-report' && report.schemaVersion === 1 &&
    report.workspaceSHA256 === baseline.production.workspaceSHA256 && manifest.workspaceSHA256 === report.workspaceSHA256, '报告、清单和生产输入版本不符。');
  requireMatch([index,manifest,report].every(r => r.engineeringApproved === false && r.readyForConstruction === false) &&
    index.regulatoryComplianceChecked === false && report.regulatoryComplianceChecked === false, '阶段资料中有不支持的签发声明。');
  requireMatch(report.dependencyEvidenceVersion===undefined||report.dependencyEvidenceVersion===1,'前置任务证据版本不支持。');
  requireMatch(same(report.parameters,workspace.parameters)&&same(report.sources,workspace.sources),'报告参数或资料来源与冻结登记不符。');
  requireMatch(await sha256(utf8.encode(missingAndReviewCSV(report))) === files.get('missing-and-review.csv')?.sha256, '校审清单与生产报告不符。');
  const sheets = read('drawing-index.json');
  requireMatch(Array.isArray(sheets) && sheets.length === manifest.drawingCount && sheets.length === index.cad.drawingCount, '图纸目录数量不一致。');
  const tasks = await checkTasks(workspace, report, index, sheets, files, members, read);
  const modelFiles = productionDeliveryModels([...files.values()], name => {
    requireMatch(files.has(name), '候选模型缺少来源回执：' + name);
    return name;
  });
  requireMatch(same(index.models, modelFiles), '模型文件目录与实际文件不符。');
  if (baseline.model?.included) {
    requireMatch(same(read('bim-and-coordination/model-and-coordination/project.tensorarchitect-building.json'), workspace.project), '交付的来源模型与冻结输入不符。');
  }
  let drawingRegister=null;
  if (Object.hasOwn(index,'drawingRegister') || Object.hasOwn(manifest,'drawingRegisterVersion') ||
      Object.hasOwn(index,'wholeBuilding') || Object.hasOwn(manifest,'wholeBuilding')) {
    requireMatch(manifest.drawingRegisterVersion===1 && index.drawingRegister?.schemaVersion===1, '全专业图纸核对目录缺失或版本不支持。');
    const rebuilt=await buildDrawingRegister({workspace,baseline,report,sheets,contents:members});
    requireMatch(same(index.drawingRegister,rebuilt), '全专业图纸清单与本版任务重建结果不一致。');
    drawingRegister={reconstructed:true,...rebuilt.summary};
  }
  const cadTransport = await checkCadTransport(sheets, members, files, manifest, index, report, read);
  const wholeBuilding=await verifyWholeBuildingAttachment({workspace,baseline,manifest,index,files,read});
  const roomCoordination=await verifyRoomCoordination(workspace,report,files,read);
  let mappedPipeStage;
  const mappedFiles=[...files.keys()].filter(n=>n.startsWith('mapped-pipe-stage/'));
  if(mappedFiles.length||index.mappedPipeStage||manifest.mappedPipeStage){
    const {addMappedPipeStage}=await import('./mapped-pipe-stage.js'),expected=new Map();
    mappedPipeStage=await addMappedPipeStage(workspace,report,read('mapped-pipe-stage/request.json'),(name,content,mime='application/json')=>expected.set(name,{content:utf8.encode(content),mime}));
    requireMatch(same(mappedPipeStage,index.mappedPipeStage)&&same(mappedPipeStage,manifest.mappedPipeStage)&&mappedFiles.length===expected.size,'Mapped pipe stage index or coverage mismatch');
    for(const [name,{content,mime}] of expected){const row=files.get(name);requireMatch(row&&row.mime===mime&&row.bytes===content.length&&row.sha256===await sha256(content),'Mapped pipe stage replay mismatch '+name);}
  }
  let slabCrossingStage;
  const slabFiles=[...files.keys()].filter(n=>n.startsWith('slab-crossing-stage/'));
  if(slabFiles.length||index.slabCrossingStage||manifest.slabCrossingStage){
    const {addSlabCrossingStage}=await import('./slab-crossing-stage.js'),expected=new Map();
    slabCrossingStage=await addSlabCrossingStage(workspace,report,read('slab-crossing-stage/request.json'),(name,content,mime='application/json')=>expected.set(name,{content:typeof content==='string'?utf8.encode(content):content,mime}));
    requireMatch(same(slabCrossingStage,index.slabCrossingStage)&&same(slabCrossingStage,manifest.slabCrossingStage)&&slabFiles.length===expected.size,'Slab crossing stage index or coverage mismatch');
    for(const [name,{content,mime}] of expected){const row=files.get(name);requireMatch(row&&row.mime===mime&&row.bytes===content.length&&row.sha256===await sha256(content),'Slab crossing stage replay mismatch '+name);}
  }
  let footingStage;
  const footingFiles=[...files.keys()].filter(n=>n.startsWith('footing-stage/'));
  if(footingFiles.length||index.footingStage||manifest.footingStage){
    const {addFootingStage}=await import('./footing-stage.js'),expected=new Map();
    footingStage=await addFootingStage(workspace,report,read('footing-stage/request.json'),(name,content,mime='application/json')=>expected.set(name,{content:typeof content==='string'?utf8.encode(content):content,mime}));
    requireMatch(same(footingStage,index.footingStage)&&same(footingStage,manifest.footingStage)&&footingFiles.length===expected.size,'Footing stage index or coverage mismatch');
    for(const [name,{content,mime}] of expected){const row=files.get(name);requireMatch(row&&row.mime===mime&&row.bytes===content.length&&row.sha256===await sha256(content),'Footing stage replay mismatch '+name);}
  }
  let finishCostStage;
  const finishFiles=[...files.keys()].filter(n=>n.startsWith('finish-cost-stage/'));
  if(finishFiles.length||index.finishCostStage||manifest.finishCostStage){
    const {addStageFinishCost}=await import('./finish-cost-stage.js'),expected=new Map();
    requireMatch(baseline.model?.included&&workspace.tasks.some(t=>t.enabled&&t.toolId==='interiors.finishes'&&t.input?.horizontalFinish?.geometryMode==='authored-polygon'),'Finish cost stage requires current authored room tasks');
    finishCostStage=await addStageFinishCost(workspace,report,(name,content,mime='application/json')=>expected.set(name,{content:utf8.encode(content),mime}));
    requireMatch(same(finishCostStage,index.finishCostStage)&&same(finishCostStage,manifest.finishCostStage)&&finishFiles.length===expected.size,'Finish cost stage index or coverage mismatch');
    for(const [name,{content,mime}] of expected){const row=files.get(name);requireMatch(row&&row.mime===mime&&row.bytes===content.length&&row.sha256===await sha256(content),'Finish cost stage replay mismatch '+name);}
  }
  const results = new Map(tasks.map(task => [task.id, task.resultSHA256]));
  const expectedReviews = workspace.reviews.map(review => ({...review,
    status:results.get(review.taskId) === review.resultSHA256 ? 'current-record' : 'stale-record',
    identityVerified:false, professionalSignoff:false}));
  requireMatch(same(report.reviews, expectedReviews), '校审记录与生产输入和任务结果不符。');
  if (Object.hasOwn(index, 'reviews')) requireMatch(same(index.reviews, report.reviews), '交付目录与报告的校审记录不符。');
  return {format:'tensorarchitect-stage-technical-receipt', schemaVersion:1, checkedAt:new Date().toISOString(),
    archiveSHA256, expectedSHA256:expected || null, archiveBytes:bytes.length, memberCount:members.size, baselineSHA256,
    verification:expected ? 'matched-issued-archive' : 'package-internally-consistent',
    project:baseline.project, model:baseline.model, production:baseline.production, tasks, models:modelFiles, cadTransport,
    ...(roomCoordination?{roomCoordination}:{}),...(mappedPipeStage?{mappedPipeStage:{...mappedPipeStage,reconstructed:true,fileCount:mappedFiles.length}}:{}),...(slabCrossingStage?{slabCrossingStage:{...slabCrossingStage,reconstructed:true,fileCount:slabFiles.length}}:{}),...(footingStage?{footingStage:{...footingStage,reconstructed:true,fileCount:footingFiles.length}}:{}),...(finishCostStage?{finishCostStage:{...finishCostStage,reconstructed:true,fileCount:finishFiles.length}}:{}),drawingRegister,wholeBuilding,drawingCount:sheets.length, reviews:report.reviews, indexedReviews:Object.hasOwn(index,'reviews'),
    engineeringApproved:false, professionalReceipt:false, readyForConstruction:false};
}
