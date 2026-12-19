/** Same-revision printable calculation record for the reviewed cage subset.
 * A record of actual discrete equilibrium actions, not a capacity calculation,
 * code-compliant building calculation book or permission to release quantities. */
import {verifyReviewedCagePackage} from './rc-cage-package-receiving.js';
import {checkJSON,escapeHTML,sha256,utf8} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const header=['sourceRevision','sourceModelSHA256','combinationResultSHA256','memberId','objectId','sectionId','materialId','sectionSHA256','caseId','caseModelSHA256','station','xM','N_N','Vy_N','Vz_N','T_Nm','My_Nm','Mz_Nm','RcN_kN','RcMx_kNm','RcMy_kNm','equilibriumWitness','maxScaledResidual'];
const fields=line=>{
 if(!/^"(?:[^"]|"")*"(?:,"(?:[^"]|"")*")*$/.test(line))fail('Action ledger CSV quoting');
 return [...line.matchAll(/"((?:[^"]|"")*)"/g)].map(m=>m[1].replace(/""/g,'"'));
};
const scalar=s=>{if(typeof s!=='string'||!s.trim()||!Number.isFinite(Number(s)))fail('Nonfinite or missing action value');return Number(s);};
function readLedger(content,report){
 if(typeof content!=='string'||!content.startsWith('\ufeff')||!content.endsWith('\r\n'))fail('Action ledger CSV framing');
 const lines=content.slice(1,-2).split('\r\n');
 if(lines.length<2||lines.length>513||JSON.stringify(fields(lines[0]))!==JSON.stringify(header))fail('Action ledger header/row budget');
 const groups=new Map(report.coverage.map(row=>[row.memberId,{row,actions:[],byCase:new Map()}]));
 const caseModels=new Map();
 for(const line of lines.slice(1)){
  const v=fields(line);
  if(v.length!==header.length)fail('Action ledger column count');
  const a=Object.fromEntries(header.map((k,i)=>[k,v[i]])),g=groups.get(a.memberId);
  if(!g||a.objectId!==g.row.objectId||a.sectionSHA256!==g.row.sectionSHA256||
     a.sourceRevision!==String(report.sourceRevision)||a.sourceModelSHA256!==report.projectSHA256||
     a.combinationResultSHA256!==report.combinationResultSHA256)fail('Action ledger source/host/section mismatch');
  if(!a.sectionId||!a.materialId||!a.caseId||!digest(a.caseModelSHA256))fail('Action ledger identity');
  if(caseModels.has(a.caseId)&&caseModels.get(a.caseId)!==a.caseModelSHA256)fail('Inconsistent case model');
  caseModels.set(a.caseId,a.caseModelSHA256);
  if(g.actions.length&&(a.sectionId!==g.actions[0].sectionId||a.materialId!==g.actions[0].materialId))fail('Inconsistent host section/material');
  for(const k of header.slice(11,21))scalar(a[k]);
  const x=scalar(a.xM);
  if(!['end-i','end-j'].includes(a.station)||(a.station==='end-i'?x!==0:!(x>0)))fail('Invalid action station');
  if(!['true','false'].includes(a.equilibriumWitness))fail('Invalid equilibrium witness');
  if(a.maxScaledResidual===''){if(a.equilibriumWitness==='true')fail('Missing residual for equilibrium witness');}
  else if(scalar(a.maxScaledResidual)<0)fail('Negative residual');
  const pair=g.byCase.get(a.caseId)??new Map();
  if(pair.has(a.station))fail('Duplicate case/station action');
  pair.set(a.station,a);g.byCase.set(a.caseId,pair);g.actions.push(a);
 }
 for(const g of groups.values()){
  if(g.byCase.size!==caseModels.size||!g.actions.length)fail('Incomplete host action coverage');
  let end;
  for(const c of caseModels.keys()){
   const pair=g.byCase.get(c);
   if(!pair||pair.size!==2||!pair.has('end-i')||!pair.has('end-j'))fail('Incomplete paired action stations');
   const x=scalar(pair.get('end-j').xM);
   if(end!==undefined&&end!==x)fail('Inconsistent member length across cases');
   end=x;
  }
 }
 return {groups,caseModels,actionCount:lines.length-1};
}
function compareActions(group,calc){
 if(!Array.isArray(calc.actions)||calc.actions.length!==group.actions.length)fail('Calculation record action coverage');
 const seen=new Set();
 for(const a of calc.actions){
  const ledger=group.byCase.get(a.caseId)?.get(a.station);
  const key=JSON.stringify([a.caseId,a.station]);
  if(!ledger||seen.has(key))fail('Calculation record action identity');
  seen.add(key);
  const values=[a.caseModelSHA256,a.xM,...['N','Vy','Vz','T','My','Mz'].map(k=>a.frameActionsSI?.[k]),a.demand?.axialKN,a.demand?.momentXKNm,a.demand?.momentYKNm,a.sectionalCheck?.converged,a.sectionalCheck?.maxScaledResidual];
  const names=['caseModelSHA256',...header.slice(11)];
  if(!names.every((k,i)=>ledger[k]===String(values[i]??'')))fail('Calculation record differs from signed action ledger');
 }
}
const esc=escapeHTML;
const table=(head,rows)=>'<table><thead><tr>'+head.map(v=>'<th>'+esc(v)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
function renderBook(report,received,ledger,manifestSHA256){
 const covered=received.received.length,unreceived=received.unreceivedCount;
 const caseTable=table(['组合 ID','分析模型 SHA256'],[...ledger.caseModels]);
 const summaries=table(['构件 ID','BIM 对象','截面 ID','材料 ID','端部工况数','钢筋候选状态','纵筋数','箍筋数','名义质量 kg（非核准）'],[...ledger.groups.values()].map(g=>[
  g.row.memberId,g.row.objectId,g.actions[0].sectionId,g.actions[0].materialId,g.actions.length,g.row.status,g.row.status==='nominal-cage-reference'?g.row.barCount:'未交付',g.row.status==='nominal-cage-reference'?g.row.hoopCount:'未交付',g.row.nominalMassKg??'未知']));
 const details=[...ledger.groups.values()].map(g=>'<section><h2>构件 '+esc(g.row.memberId)+'</h2><p>BIM 对象 '+esc(g.row.objectId)+'；截面 SHA256：'+esc(g.row.sectionSHA256)+'</p><p>钢筋候选状态：'+esc(g.row.status)+(g.row.reason?'；原因：'+esc(g.row.reason):'')+'</p>'+
  table(['组合','站位','x m','N N','Vy N','Vz N','T N·m','My N·m','Mz N·m','RC N kN','RC Mx kN·m','RC My kN·m','平衡见证','缩放残差'],
   g.actions.map(a=>[a.caseId,a.station,a.xM,a.N_N,a.Vy_N,a.Vz_N,a.T_Nm,a.My_Nm,a.Mz_Nm,a.RcN_kN,a.RcMx_kNm,a.RcMy_kNm,a.equilibriumWitness,a.maxScaledResidual||'未提供']))+'</section>').join('');
 return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>结构计算记录（候选）</title><style>body{font:13px sans-serif;color:#17212b;margin:24px}h1,h2{margin-top:24px}p{overflow-wrap:anywhere}table{width:100%;border-collapse:collapse;margin:12px 0;font-size:11px}td,th{border:1px solid #aaa;padding:5px;overflow-wrap:anywhere}th{text-align:left;background:#edf1f4}td{font-variant-numeric:tabular-nums}section{break-inside:avoid}thead{display:table-header-group}@page{size:A3 landscape;margin:12mm}@media print{body{margin:0}}</style></head><body>'+
  '<h1>结构计算记录（候选）— 非施工依据</h1><p>项目：'+esc(report.projectId)+'；源版本：'+esc(report.sourceRevision)+'</p>'+
  '<p>项目 SHA256：'+esc(report.projectSHA256)+'<br>组合结果 SHA256：'+esc(report.combinationResultSHA256)+'<br>箍筋回执 SHA256：'+esc(report.hoopReceiptSHA256)+'<br>源成果包 SHA256：'+esc(manifestSHA256)+'</p>'+
  '<p>梁柱分析映射 '+ledger.groups.size+' 个，离散端部作用 '+ledger.actionCount+' 条；已回读钢筋候选 '+covered+' 个；未交付钢筋候选 '+unreceived+' 个。已生成候选名义质量 '+esc(received.nominalMassKg)+' kg；缺失构件不能按零用量计。</p>'+
  '<p>符号与单位沿用同版分析台账：杆件局部内力为 N / N·m，RC 需求为 kN / kN·m。保留同一组合的同时作用，未拼接极值。平衡见证不等于承载力或规范验算。</p>'+
  '<h2>组合与分析版本</h2>'+caseTable+'<h2>逐构件覆盖与候选量</h2>'+summaries+details+
  '<h2>未覆盖的工程验收范围</h2><p>本记录不包含完整楼板、墙体、基础及节点配筋，地基承载与沉降复核、整体稳定与抗震、连续构件承载力、锚固搭接或施工构造验收。未完成 IFC/DWG 及建筑师正式接收。本记录不授权施工、模型采纳或工程量发布。</p></body></html>\n';
}
/** Reads actual current package bytes, preserving even the unassigned members'
 * action rows. Only the candidate record is exported; the issuing manifest is
 * unchanged. Callers must bind a new receipt after any engineering revision. */
export async function buildReviewedCageCalculationBook(pkg,expected){
 const files=pkg?.files;
 if(!Array.isArray(files)||files.length>1284)fail('Cage file coverage mismatch');
 checkJSON(pkg.manifest);checkJSON(pkg.report);
 const snapshot={manifest:structuredClone(pkg.manifest),report:structuredClone(pkg.report),manifestSHA256:pkg.manifestSHA256,files:files.map(f=>({name:f.name,content:f.content,bytes:f.bytes,sha256:f.sha256}))};
 expected={manifestSHA256:expected?.manifestSHA256,hoopReceiptSHA256:expected?.hoopReceiptSHA256};
 const received=await verifyReviewedCagePackage(snapshot,expected);
 const byName=new Map(snapshot.files.map(f=>[f.name,f.content]));
 const ledger=readLedger(byName.get('actions.csv'),snapshot.report);
 for(const g of ledger.groups.values()){
  if(g.row.status!=='nominal-cage-reference')continue;
  const name=g.row.fileNames.find(n=>n.endsWith('/calculation.json'));
  compareActions(g,JSON.parse(byName.get(name)));
 }
 const content=renderBook(snapshot.report,received,ledger,expected.manifestSHA256);
 return {format:'tensorarchitect-reviewed-cage-calculation-book',schemaVersion:1,
  sourceManifestSHA256:expected.manifestSHA256,sourceReceiptSHA256:expected.hoopReceiptSHA256,
  memberCount:ledger.groups.size,combinationCount:ledger.caseModels.size,actionCount:ledger.actionCount,
  receivedCageCount:received.received.length,unreceivedCageCount:received.unreceivedCount,
  file:{name:'structural-calculation-reference.html',content,bytes:utf8.encode(content).length,sha256:await sha256(content)},
  engineeringApproved:false,readyForConstruction:false,wholeBuildingVerified:false,quantityRelease:false};
}
