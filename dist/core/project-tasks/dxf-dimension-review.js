import {browserSHA256} from '../browser-ids.js';
import {intakeZip} from '../project-intake-archive.js';
import {readIntakeOriginal} from './intake-original.js';

const maxBytes = 32 * 1024 * 1024;
const scales = new Map([[1, .0254], [2, .3048], [4, .001], [5, .01], [6, 1]]);
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const jobInstructions = [
  'DXF 线性尺寸复核',
  '在本机解压本包，保留 source.dxf、request.json 和随包的 Python 读取器。',
  '使用 Python 3.12 安装依赖：python -m pip install -r requirements-cad.txt',
  '执行：python dxf-linear-dimensions.py source.dxf --project-request request.json --output dimensions.json',
  '收到回执后，用此命令重新读取原图并核对整份结果：python dxf-linear-dimensions.py source.dxf --project-request request.json --verify-readback dimensions.json',
  '在项目接收页将 dimensions.json 添加为资料原件，选中原始 DXF 和该 JSON，点击「核对线性尺寸」。',
  '几何值来自模型空间 XY 平面内显式标注的定义点。覆盖文字、图纸空间及块内标注需单独校核。'
].join('\n') + '\n';

function requireSaved(intake) {
  if (!intake?.dossier?.id || !Number.isSafeInteger(intake.dossier.sourceRevision) || intake.dossier.sourceRevision < 1)
    throw new Error('请先保存本项目的原始图纸。');
}

export async function createDimensionJob(intake, documentId, program) {
  requireSaved(intake);
  const {doc, bytes} = await readIntakeOriginal(intake, documentId, '.dxf');
  if (!bytes.length || bytes.length > maxBytes) throw new Error('尺寸读取器支持不超过 32 MiB 的 DXF 原件。');
  if (!(program instanceof Uint8Array) || !program.length || program.length > 1024*1024)
    throw new Error('未取得有效的尺寸读取器。');
  const request = {format:'tensorarchitect-dxf-dimension-request', schemaVersion:1,
    dossierId:intake.dossier.id, documentId:doc.id, sourceName:doc.originalName, sourceSHA256:doc.sha256,
    sourceBytes:doc.bytes, sourceRevision:intake.dossier.sourceRevision, toolSHA256:await browserSHA256(program)};
  return intakeZip([{name:'source.dxf', content:bytes},
    {name:'request.json',content:JSON.stringify(request,null,2)+'\n'},
    {name:'dxf-linear-dimensions.py',content:program},
    {name:'requirements-cad.txt',content:'ezdxf==1.4.5\n'}, {name:'README.txt',content:jobInstructions}]);
}

function planarPoint(p) {
  return Array.isArray(p) && p.length === 3 && p.every(v=>Number.isFinite(v) && Math.abs(v)<=1e6) && Math.abs(p[2])<=1e-10;
}

function validateRecord(row) {
  if (row.type !== 'DIMENSION' || !['linear','aligned'].includes(row.kind) || row.reviewRequired !== true ||
      row.displayValueVerified !== false || typeof row.rawText !== 'string' || typeof row.dimstyle !== 'string' ||
      !Number.isFinite(row.displayScale) || !Number.isFinite(row.angleDegrees) || Math.abs(row.angleDegrees)>360 ||
      !Array.isArray(row.definitionPointsMetres) || row.definitionPointsMetres.length !== 2 ||
      !row.definitionPointsMetres.every(planarPoint) || !planarPoint(row.dimensionLinePointMetres))
    throw new Error('标注几何或待审状态有误：'+row.handle);
  const [p,q] = row.definitionPointsMetres, dx=q[0]-p[0], dy=q[1]-p[1], angle=row.angleDegrees*Math.PI/180;
  const length = row.kind==='aligned' ? Math.hypot(dx,dy) : Math.abs(dx*Math.cos(angle)+dy*Math.sin(angle));
  if (row.kind==='aligned' && Math.abs(Math.atan2(dy,dx)*180/Math.PI-row.angleDegrees)>1e-8 ||
      !Number.isFinite(row.geometricLengthMetres) || length<=1e-8 ||
      Math.abs(row.geometricLengthMetres-length)>Math.max(1e-10,length*1e-12))
    throw new Error('标注尺寸与报告内的定义点、方向复算不符：'+row.handle);
}

export async function readDimensionReport(intake, documentId, reportId) {
  requireSaved(intake);
  const source = await readIntakeOriginal(intake,documentId,'.dxf');
  const report = await readIntakeOriginal(intake,reportId,'.json');
  if (report.bytes.length>maxBytes) throw new Error('尺寸复核 JSON 超过 32 MiB。');
  const packet=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(report.bytes));
  const r=packet?.request, m=packet?.measurement;
  if (packet?.format!=='tensorarchitect-dxf-dimension-readback' || packet.schemaVersion!==1 ||
      r?.format!=='tensorarchitect-dxf-dimension-request' || r.schemaVersion!==1 ||
      r.dossierId!==intake.dossier.id || r.documentId!==source.doc.id || r.sourceName!==source.doc.originalName ||
      r.sourceSHA256!==source.doc.sha256 || r.sourceBytes!==source.doc.bytes || !digest(r.toolSHA256) ||
      !Number.isSafeInteger(r.sourceRevision) || r.sourceRevision<1 || r.sourceRevision>intake.dossier.sourceRevision)
    throw new Error('尺寸复核记录与所选项目、原件或来源版本不一致。');
  if (m?.sourceSHA256!==r.sourceSHA256 || m.sourceBytes!==r.sourceBytes || m.engineeringApproved!==false ||
      m.intakeReady!==false || m.candidateOnly!==true || !scales.has(m.insunits) || scales.get(m.insunits)!==m.metresPerUnit ||
      typeof packet.reader!=='string' || !packet.reader.trim() ||
      !Array.isArray(m.records) || !Array.isArray(m.omissions) || m.records.length+m.omissions.length>100000)
    throw new Error('尺寸记录的单位、原件摘要或校核范围有误。');
  const handles=new Set();
  for (const rows of [m.records,m.omissions]) for (const row of rows) {
    if (!row || typeof row.handle!=='string' || !/^[A-F0-9]{1,32}$/i.test(row.handle) ||
        handles.has(row.handle.toUpperCase()) || typeof row.layer!=='string' || !row.layer ||
        typeof row.type!=='string' || !row.type) throw new Error('图元标识缺失或重复。');
    handles.add(row.handle.toUpperCase());
    if (rows===m.records) validateRecord(row);
    else if (typeof row.reason!=='string' || !row.reason) throw new Error('遗漏图元缺少原因。');
  }
  return {source:source.doc, report:report.doc, reader:packet.reader, request:r, measurement:m};
}

export function dimensionSummary(review) {
  const {source,reader,request,measurement:m}=review;
  const rows=[source.originalName+' · 资料版本 '+request.sourceRevision+' · '+reader,
    '原件 SHA-256 '+source.sha256,
    '单位换算 '+m.metresPerUnit+' m/图纸单位 · '+m.records.length+' 个线性尺寸 · '+m.omissions.length+' 个解析遗漏',
    '已用报告内的定义点复算几何长度。标注显示值和工程含义待校审。'];
  for(const row of m.records.slice(0,100)) rows.push('#'+row.handle+' · '+row.layer+' · '+row.geometricLengthMetres+' m · 标注原文 '+JSON.stringify(row.rawText)+' · 显示倍率 '+row.displayScale);
  for(const row of m.omissions.slice(0,100)) rows.push('#'+row.handle+' · '+row.type+' · '+row.reason);
  if(m.records.length>100 || m.omissions.length>100) rows.push('本页每类最多显示 100 条，完整记录见所选 JSON。');
  return rows.join('\n');
}
