/** Same-snapshot analytical attachment. Rebuild only with the local solver
 * and checked JSON. Never execute scripts or open HTML from a received ZIP. */
import {escapeHTML as e, hashJSON, sha256, utf8} from '../production-data.js';

const root = 'whole-building/';
const labels = {
  inventory:'待补结构条件', 'topology-review':'已核对连接，待补计算条件',
  'selected-static':'选定范围静力计算', 'whole-static-candidate':'整栋静力候选，待专业复核',
};
const titles = {
  'packet.json':'输入条件', 'whole-static.json':'计算范围与摘要', 'review.json':'完整模型与复核结果',
  'gaps.csv':'缺项清单', 'balance.csv':'组合平衡', 'storey-cuts.csv':'楼层截面', 'column-response.csv':'柱端响应', 'footing-reactions.csv':'基础支反力',
};
const num = value => Number.isFinite(value) ? String(Number(value.toPrecision(7))) : '—';
function table(head, rows) {
  return '<div class="production-table-scroll"><table><thead><tr>' +
    head.map(v => '<th>' + e(v) + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(row => '<tr>' + row.map(v => '<td>' + e(v) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div>';
}

function nodeSummary(j) {
  if(!j)return '';
  return '<h4>共享节点 · 纵筋几何联查</h4><p>'+j.joints+' 个共享节点，'+j.memberPairs+' 对相邻构件，'+
    j.openEnds+' 个已建模端头待核锚固。'+j.clashCandidates+' 处包络接触或交会候选，'+
    j.missingJoints+' 个节点缺少部分钢筋笼，'+j.limitedPairs+' 对超出比较范围。</p>'+
    '<p>相向构件中，'+j.alignedPairs+' 对轴线对齐，'+j.offsetPairs+' 对错位或未匹配，'+j.diameterChangePairs+
    ' 对变径。对齐不证明已连接。未核搭接、锚固、弯钩或受力传递。</p>'+
    '<details><summary>逐节点检查 · '+j.referenceDXF+' 张三视图参考 DXF</summary>'+
    table(['节点','已知端头','交会候选','缺笼构件','范围'],j.nodes.map(n=>[n.nodeId,n.openEnds,n.candidates,
      n.missing.join('、')||'—',n.incomplete?'不完整':'仅几何']))+'</details>';
}

function solverTable(rows) {
  if(!rows)return '';
  return '<h4>Skyline 稀疏静力求解</h4>'+
    table(['组合','框架节点','自由度（自由）','剖面存储项','后向误差','力残差','力矩残差','能量残差'],
      rows.map(r=>[r.id,r.frameNodes,r.freeDofs,r.profileEntries,num(r.freeBackwardError),num(r.forceResidual),num(r.momentResidual),num(r.energyResidual)]));
}

function memberSummary(m) {
  if(!m)return '';
  const {rc,hoops,cages}=m;
  return '<h4>梁柱端力与配筋复核</h4><p>'+m.members+' 根杆件 · '+m.endRows+' 组同工况端力 · '+
    m.controlRows+' 条分量极值。每条极值保留全部并列控制组合，截面复核采用同一组合的完整内力。</p>'+
    (rc?'<p>显式试配 '+rc.members+' / '+m.members+' 根。'+rc.stations+' 个端截面工况中，'+rc.unproven+' 个未证明平衡。</p>':
      '<p>未提供试配截面，未计算配筋。</p>')+
    (hoops?'<p>箍筋候选覆盖 '+hoops.members+' / '+m.members+' 根，共 '+hoops.rings+' 道理想箍圈。</p>':'')+
    (cages?'<p>已复核 '+cages.received+' / '+m.members+' 个钢筋笼参考模型，'+cages.referenceDXF+
      ' 张截面与立面参考 DXF。'+cages.bars+' 根直筋、'+cages.rings+' 道箍圈。'+
      (cages.received?'已出参考图的构件名义合计 '+num(cages.nominalMassKg)+' kg。':'')+
      (m.jointReview?'未出图的构件用量未知。未核下料与施工签审。</p>':'未出图的构件用量未知。未核节点、锚固、下料及施工签审。</p>'):'')+
    nodeSummary(m.jointReview);
}

function memberBook(m,hasJointActions=false) {
  if(!m)return '';
  const link=(name,label)=>'<a href="'+e(name)+'">'+e(label)+'</a>';
  const links=[link('member-end-actions.csv','同组合局部端力及轴向基底'),link('member-controls.csv','分量极值与控制组合')];
  if(m.rc)links.push(link('rc-actions.csv','截面平衡记录'),link('rc-coverage.csv','试配范围'));
  if(m.hoops)links.push(link('hoop-candidates.csv','箍筋站位'),link('hoop-coverage.csv','箍筋覆盖范围'));
  if(m.cages)links.push(link('cages/coverage.csv','钢筋笼构件清单'),link('cages/manifest.json','参考图文件摘要'));
  const joints=m.jointReview;
  if(joints)links.push(link('joints/review.json','节点与几何依据'),link('joints/pairs.csv','构件对与净距'),link('joints/bars.csv','钢筋端头坐标'));
  if(joints&&hasJointActions)links.push(link('joints/end-actions.csv','同工况有符号节点端力参考（非锚固或承载力验收）'));
  const nodeLinks=joints?'<h3>节点协调参考图</h3><p>1∶1 毫米制，按节点查看三向投影。缺失构件不得作为零间隙处理。</p><ul>'+
    joints.drawings.map(v=>'<li>'+link(v.path,v.nodeId+' · 节点 DXF')+'</li>').join('')+'</ul>':'';
  const data='<h3>梁柱计算明细</h3><p>原始局部端力沿构件 I 至 J 方向，力用 N、力矩用 N·m。'+
    '截面表另按截面受力约定换算。分量极值不得拼成新工况。离散截面平衡不代表承载力满足要求。</p><p>'+
    links.join(' · ')+'</p>';
  if(!m.cages)return data;
  const labels={'section.dxf':'截面 DXF','elevation.dxf':'立面 DXF','schedule.csv':'钢筋表',
    'geometry.json':'局部及空间几何','calculation.json':'计算依据'};
  return data+nodeLinks+'<h3>逐构件配筋参考图</h3><p>毫米制 1∶1。仅含等面积换算的试配直筋和理想闭合箍圈，不计入全专业施工图数量。</p><ul>'+
    m.cages.coverage.map(row=>'<li>'+e(row.objectId)+' · '+e(row.memberId)+'　'+
      (row.fileNames.length?row.fileNames.map(path=>link('cages/'+path,labels[path.split('/').at(-1)])).join(' · '):
        '未出图 · '+e(row.status)+(row.reason?' · '+e(row.reason):''))+'</li>').join('')+'</ul>';
}

export function wholeBuildingHTML(report) {
  const cases = report.cases;
  return '<h3>整栋结构 · ' + e(labels[report.status]) + '</h3>' +
    '<p>模型修订 ' + e(report.sourceRevision) + ' · ' + report.floors.length + ' 个楼层 · ' +
    cases.length + ' 个组合 · ' + report.gaps.length + ' 项待核。结构范围仅限本次有依据的构件与工况，未经专业签审。</p>' +
    '<p>已映射 ' + e(report.coverage.analysisObjects) + ' / ' + e(report.coverage.liveStructuralObjects) + ' 个在用结构对象。已匹配洞口 ' +
    e(report.coverage.matchedOpenings) + ' / ' + e(report.coverage.liveOpenings) + ' 个。</p>' +
    (report.floors.length ? table(['楼层','标高 m','柱','梁','墙','板','基础','未覆盖对象'],report.floors.map(f =>
      [f.levelId,num(f.elevationM),f.liveCounts.column,f.liveCounts.beam,f.liveCounts.wall,f.liveCounts.slab,f.liveCounts.foundation,f.unrepresentedObjectIds.length])) : '') +
    (cases.length ? table(['组合','竖向外力 N','竖向反力 N','相对不平衡','框架峰值位移 mm'],
      cases.map(row => [row.id,num(row.appliedZN),num(row.reactionZN),num(row.relativeVerticalError),
        num(Number.isFinite(row.peakFrameTranslationM) ? row.peakFrameTranslationM * 1000 : null)])) :
      '<p>本次没有可复算的静力结果。支座、连接、截面、材料和荷载均须有来源。</p>') +
    solverTable(report.staticSolver) + memberSummary(report.memberReview) +
    (report.gaps.length ? '<details open><summary>待核事项（前 20 条）</summary>' +
      table(['楼层','对象','原因'],report.gaps.slice(0,20).map(row => [row.levelId || '—',row.objectId || '—',row.message || row.code])) + '</details>' : '');
}

export function wholeBuildingIndexHTML(entry, {links=true}={}) {
  if (!entry) return '<p>本包未附整栋结构复算资料。任务级计算书只覆盖各自范围。</p>';
  const link = (path, text) => links ? '<a href="' + e(path) + '">' + e(text) + '</a>' : e(text);
  return wholeBuildingHTML(entry.summary) + '<p>' +
    link(root+'calculation-book.html','查看结构计算书') + ' · ' +
    link(root+'gaps.csv','全部缺项') + ' · ' + link(root+'packet.json','复算条件') + '</p>';
}

function calculationBook(projectName,report,hasJointActions=false) {
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
    '<title>整栋结构复核 · '+e(projectName)+'</title><style>body{max-width:1080px;margin:auto;padding:28px;font:15px/1.6 system-ui;color:#183f3e}'+
    'table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccd9db;padding:8px;text-align:left}th{background:#eef5f3}'+
    'p,td{overflow-wrap:anywhere}.production-table-scroll{overflow:auto}a{color:#075a51}li{margin:.5em 0}</style>' +
    '<h1>' + e(projectName) + '</h1>' + wholeBuildingHTML(report) +
    report.cases.map(c => '<h3>'+e(c.id)+' · 楼层截面传力</h3>' +
      table(['截面标高 m','状态','Fx N','Fy N','Fz N','Mx N·m','My N·m','Mz N·m'],c.storeyCuts.map(cut =>
        [num(cut.elevationM),cut.status,...Array.from({length:6},(_,i)=>num(cut.transfer?.[i]))])) +
      '<details><summary>柱端相对位移与轴向缩短</summary>' +
      table(['楼层','构件','下端','上端','Δx mm','Δy mm','缩短 mm','水平位移比'],c.columnResponses.map(r =>
        [r.levelId,r.objectId,r.lowerNodeId,r.upperNodeId,num(1000*r.dxM),num(1000*r.dyM),num(1000*r.shorteningM),num(r.horizontalDriftRatio)])) +
      '</details>').join('') +
    memberBook(report.memberReview,hasJointActions) +
    '<h3>模型与工况依据</h3><p>竖向外力与反力按全局 Z 轴带符号计入。计算组合和楼层截面数据来自同一版分析模型。'+
    '静力平衡不能代替抗震、承载力、配筋、构造和地基专项审查。</p>' +
    '<ul>'+report.limitations.map(v=>'<li>'+e(v)+'</li>').join('')+'</ul>' +
    '<p>模型 SHA-256<br>'+e(report.projectSHA256)+'</p><p>条件 SHA-256<br>'+e(report.packetSHA256)+'</p><ul>'+
    Object.entries(titles).filter(([name])=>name!=='footing-reactions.csv'||report.cases.some(c=>c.footingReactions)).map(([path,title]) => '<li><a href="'+path+'">'+title+'</a></li>').join('')+
    '</ul><a href="../delivery-index.html">返回全专业交付目录</a></html>';
}

export async function buildWholeBuildingAttachment(workspace, baseline, packet, expectedReportSHA256) {
  return rebuildAttachment(workspace,baseline,packet,expectedReportSHA256);
}

async function rebuildAttachment(workspace,baseline,packet,expectedReportSHA256,version) {
  if (!baseline?.model?.included || !workspace.project) throw new Error('整栋结构复算需要已冻结的当前项目 BIM。');
  const {runWholeBuildingStatic} = await import('../structural/whole-building-static.js');
  const {report,reportSHA256,files} = await runWholeBuildingStatic(workspace,packet,{legacyV1:version===1,legacyV2:version===2});
  if (report.projectSHA256 !== await hashJSON(workspace.project) ||
      report.sourceRevision !== baseline.model.modelRevision ||
      (expectedReportSHA256 !== undefined && reportSHA256 !== expectedReportSHA256))
    throw new Error('整栋结构结果与本次冻结模型或预览不一致，请重新核对条件。');
  const attachments = Object.keys(files).map(name => {
    const memberFile=/^(?:member-end-actions|member-controls|rc-actions|rc-coverage|hoop-candidates|hoop-coverage)\.csv$/.test(name);
    const cageFile=/^cages\/(?:(?:coverage\.(?:csv|json)|manifest\.json|actions\.csv|nominal-hoops\.csv)|members\/member-\d{4}\/(?:(?:section|elevation)\.dxf|(?:geometry|calculation)\.json|schedule\.csv))$/.test(name);
    const jointFile=report.schemaVersion===3 && /^joints\/(?:review\.json|(?:pairs|bars|end-actions)\.csv|joint-\d{4}\.dxf)$/.test(name);
    if (!Object.hasOwn(titles,name) && !memberFile && !cageFile && !jointFile) throw new Error('结构输出类型未登记');
    if (typeof files[name] !== 'string') throw new Error('缺少结构复核原件 ' + name);
    return {name:root+name,content:files[name],mime:name.endsWith('.dxf')?'application/dxf':name.endsWith('.csv')?'text/csv':'application/json'};
  });
  attachments.push({name:root+'calculation-book.html',content:calculationBook(baseline.project.name,report,Object.hasOwn(files,'joints/end-actions.csv')),mime:'text/html'});
  const {status,sourceRevision,cases,floors,gaps,coverage} = report;
  const entry = {schemaVersion:report.schemaVersion,projectId:baseline.project.id,documentId:baseline.model.documentId,
    modelSHA256:baseline.model.sha256,workspaceSHA256:baseline.production.workspaceSHA256,
    reportSHA256,packetSHA256:report.packetSHA256,reviewSHA256:report.reviewSHA256,
    summary:{status,sourceRevision,coverage,floors,gaps,...(report.staticSolver?{staticSolver:report.staticSolver}:{}),...(report.memberReview?{memberReview:report.memberReview}:{}),
      cases:cases.map(({id,appliedZN,reactionZN,relativeVerticalError,peakFrameTranslationM})=>
        ({id,appliedZN,reactionZN,relativeVerticalError,peakFrameTranslationM}))},
    engineeringApproved:false,wholeBuildingVerified:false,readyForConstruction:false};
  return {entry,attachments};
}

export async function verifyWholeBuildingAttachment({workspace,baseline,manifest,index,files,read}) {
  const present = [...files.keys()].filter(name=>name.startsWith(root));
  if (!present.length && !Object.hasOwn(index,'wholeBuilding') && !Object.hasOwn(manifest,'wholeBuilding')) return null;
  const marker=manifest.wholeBuilding;
  if (![1,2,3].includes(marker?.schemaVersion) || !marker.reportSHA256 || index.wholeBuilding?.schemaVersion!==marker.schemaVersion) throw new Error('整栋结构目录或结果标识缺失。');
  const {entry,attachments}=await rebuildAttachment(workspace,baseline,read(root+'packet.json'),marker.reportSHA256,marker.schemaVersion);
  if (await hashJSON(entry)!==await hashJSON(index.wholeBuilding) || present.length!==attachments.length)
    throw new Error('整栋结构复算与交付目录不一致。');
  for (const f of attachments) {
    const actual=files.get(f.name);
    if (actual?.mime!==f.mime || actual.sha256!==await sha256(utf8.encode(f.content)))
      throw new Error('整栋结构复算文件不一致 · '+f.name);
  }
  const m=entry.summary.memberReview, joints=m?.jointReview;
  const extra={};
  if(entry.summary.staticSolver)extra.staticSolver=entry.summary.staticSolver;
  if(joints){
    const {nodes,drawings,...summary}=joints;
    extra.jointReview=summary;
  }
  return {...extra,...(m?{memberReview:{endRows:m.endRows,controlRows:m.controlRows,rcStations:m.rc?.stations??null,
    cageReferences:m.cages?.received??null,referenceDXF:m.cages?.referenceDXF??null,quantityRelease:false}}:{}),
    status:entry.summary.status,reportSHA256:entry.reportSHA256,packetSHA256:entry.packetSHA256,
    caseCount:entry.summary.cases.length,gapCount:entry.summary.gaps.length,recomputed:true,
    wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false};
}
