/** All user-supplied names and messages are rendered as text. No archive content is mounted. */
import {readPlatformProjectContext} from '../core/platform-project.js';

function render(doc, report, locate) {
  const {current, previous, difference} = report;
  const el = (tag, text, css) => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (css) node.className = css;
    return node;
  };
  const fragment = doc.createDocumentFragment();
  const group = (title, values) => {
    const details = el('details'), list = el('ul');
    details.append(el('summary',title+' · '+values.length),list);
    for (const item of values) list.append(el('li',item));
    return details;
  };
  const issueText=i=>[i.owner,i.objectId,i.field,i.code].map(v=>v??'未确认').join(' / ');
  const issueList=items=>items===null?'无本范围凭据':items.length?items.map(issueText).join('；'):'所附范围未报告问题';
  const heading = el('section',undefined,'review-head');
  heading.append(el('h3',current.projectName+' · 生产修订 '+current.revision),
    el('p',(current.modelIncluded?'模型修订 '+current.modelRevision:'未附来源模型')+'　/　要求修改 '+current.changeRequestCount+' 条　/　历史意见 '+current.staleReviewCount+' 条'));
  const totals = el('div',undefined,'review-totals');
  for (const [label,n] of [['任务',current.tasks.length],['生产图',current.drawingCount],['计算书',current.calculationBookCount],['包内文件',current.fileCount]]) {
    const item = el('div'); item.append(el('strong',n),el('span',label)); totals.append(item);
  }
  heading.append(totals);
  fragment.append(heading,el('p','仅核对阶段包的技术一致性。图纸数量不代表施工图深度，未据此判定规范合规、专业签审或施工放行。','review-warning'));
  const register=current.drawingRegister,structure=current.wholeBuilding;
  if (register) fragment.append(el('p','逐张核对 '+register.disciplineCount+' 个专业，'+register.deliverableCount+' 类成果中 '+
    register.missingDeliverableCount+' 类缺失，'+register.referenceOnlyDeliverableCount+' 类仅参考。另核对 '+
    register.coordinationDrawingCount+' 张协调底图，'+register.sourceIFCCount+' 份来源 IFC。'));
  if (structure) fragment.append(el('p','整栋结构复算一致 · '+structure.caseCount+' 个组合，'+structure.gapCount+
    ' 项待核。'+(structure.caseCount?'本次仅核对所附分析范围。':'仅核对清单，未执行静力求解。')));
  const members=structure?.memberReview;
  if (members) fragment.append(el('p','重建 '+members.endRows+' 组构件端力及 '+members.controlRows+' 条分量极值。'+
    (members.rcStations===null?'未附试配截面。':'复算 '+members.rcStations+' 个端截面工况。')+
    (members.referenceDXF===null?'未附钢筋笼参考图。':'已核对 '+members.cageReferences+' 个构件、'+members.referenceDXF+
      ' 张配筋参考 DXF，不计入施工图或核准工程量。')));
  if (structure?.staticSolver) fragment.append(el('p','已独立重开 Skyline 稀疏静力记录，框架节点 '+
    structure.staticSolver[0].frameNodes+' 个，组合 '+structure.staticSolver.length+' 个。'));
  const joints=structure?.jointReview;
  if(joints)fragment.append(el('p','共享节点 '+joints.joints+' 个，节点参考图 '+joints.referenceDXF+' 张，'+
    joints.clashCandidates+' 处交会候选，'+joints.missingJoints+' 个节点钢筋数据不全。锚固与连接仍待复核。'));
  // The optional supplement is replayed by the stage receiver, never inferred from an ordinary task.
  if (current.roomCoordination || previous?.roomCoordination) {
    for (const [label,snapshot] of [['本版',current],['基准版',previous]]) {
      if (!snapshot) continue;
      const r=snapshot.roomCoordination;
      if (!r?.reconstructed) {
        fragment.append(el('p',label+'：未取得房间跨专业复算凭据；不代表无需校核或成果已删除。','review-warning'));
        continue;
      }
      const value=(n,unit)=>n===null||n===undefined?'未确认':String(n)+' '+unit;
      const rows=r.rooms.map(room=>room.spaceId+' · 楼层 '+room.levelId+'；几何 '+room.geometryStatus+
        '；面积 '+value(room.areaM2,'m²')+'；显热 '+value(room.sensibleW,'W')+
        '；需求送风 '+value(room.requiredFlowM3S,'m³/s')+'；机电问题 '+room.mechanicalIssueCount+
        '；结构荷载传递 '+(room.loadTransferVerified?'已核对所附范围':'未核实')+
        '；洞口 '+room.apertures.map(a=>a.openingId+' / '+a.wallId+' '+value(a.widthM,'m')+' × '+value(a.heightM,'m')).join('、'));
      const details=group(label+'房间跨专业技术接收',rows);details.open=true;
      details.append(el('p','冻结模型修订 '+r.projectRevision+'；模型 SHA-256 '+r.projectSHA256+
        '；门窗表任务 '+r.scheduleTaskId+'；复算文件 '+r.fileCount+'；结构阶段 '+r.structuralStage));
      if(snapshot.roomActionItems){
        const actions=group(label+'房间机电补件 · 责任角色 / 对象 / 字段 / 原因',snapshot.roomActionItems.flatMap(room=>
          room.issues.map(i=>room.levelId+' / '+room.spaceId+' · '+issueText(i))));
        if(snapshot===current) for(const room of snapshot.roomActionItems){
          const evidence=r.rooms.find(x=>x.levelId===room.levelId&&x.spaceId===room.spaceId);
          if(!evidence)continue;
          for(const issue of room.issues.filter(i=>i.objectId===room.spaceId||evidence.apertures.some(a=>a.openingId===i.objectId))){
            const button=el('button','定位当前 BIM · '+issue.objectId+' / '+issue.field,'button secondary');button.type='button';
            button.addEventListener('click',()=>locate(current,null,issue.objectId,{levelId:room.levelId,spaceId:room.spaceId,issue}));actions.append(button);
          }
        }
        actions.append(el('p','定位仅选择同版对象；缺失专业条件仍须在对应任务中补录，不自动修改或签审。'));
        actions.open=true;details.append(actions);
      }
      fragment.append(details);
    }
    fragment.append(el('p','仅核对所附冻结房间、门窗表、暖通与结构关联；未核验原始资料、实时模型、完整结构设计或正式签审。缺值不是零。不同条件的数值不直接相减。','review-warning'));
  }
  if(current.mappedPipeBudget || previous?.mappedPipeBudget){
    const value=(n,u)=>n===null||n===undefined?'未确认':String(n)+' '+u;
    for(const [label,snapshot] of [['本版',current],['基准版',previous]]){
      if(!snapshot)continue;
      const b=snapshot.mappedPipeBudget;
      if(!b){fragment.append(el('p',label+'：无管段量价复算凭据，不代表无管段或零预算。','review-warning'));continue;}
      const details=group(label+'已复算管段量价',b.lines.map(v=>v.objectId+' / '+v.systemId+'；长度 '+value(v.quantityM,'m')+'；单价 '+value(v.unitRate,b.currency+'/m')+'；金额 '+value(v.amount,b.currency)+'；'+v.status+'；来源 '+(v.priceSource||'未确认')+' / '+(v.priceDate??'未确认')));
      details.open=true;details.append(el('p','已知小计 '+value(b.knownSubtotal,b.currency)+'；仅所附直管段，全工程预算未确认。'));fragment.append(details);
    }
  }
  // Native replay proves only consistency with the frozen input; it is not live review or approval.
  for (const [label,snapshot] of [['本版',current],['基准版',previous]]) {
    if (!snapshot) continue;
    const maintenance=snapshot.tasks.filter(t=>t.toolId==='interiors.mixed-maintenance.bim');
    if (!maintenance.length) continue;
    const rows=maintenance.map(t=>{
      const r=t.mixedMaintenanceReceipt;
      if (!r || r.nativeReplayVerified!==true) return t.title+' · '+t.id+'：未取得原生复算凭据（'+t.status+'）。';
      return t.title+' · '+t.id+'：冻结输入复算一致；'+(r.selectedScopeClear?'所选包络净距满足':'所选范围仍需修正或复核')+
        '；模型修订 '+r.projectRevision+'；模型 SHA-256 '+r.projectSHA256+'；凭据 SHA-256 '+r.receiptSHA256;
    });
    const details=group(label+'综合检修技术接收',rows);details.open=true;
    for (const t of maintenance) {
      const f=t.mixedMaintenanceFindings;
      if (!f) continue;
      const where='建筑 '+f.buildingId+' / 楼层 '+f.levelId+' / 设备 '+f.hostObjectId+' / 检修区 '+f.zoneId+
        (f.spaceId===null?' / 房间未定位':' / 房间 '+f.spaceId);
      const metricName={'conservative-capsule-margin':'保守胶囊净距裕量','separating-axis-projection-gap':'分离轴投影间隙（非实际最短距离）'};
      const findings=f.findings.map(x=>x.objectId+' · '+x.status+' · '+
        ({reviewed:'已校核',unreviewed:'未审',unselected:'未选择'}[x.scope])+
        (x.metric?'；'+metricName[x.metric.kind]+' '+(x.metric.valueM*1000).toFixed(3)+' mm':'；无已校核数值')+
        (x.missing.length?'；缺项 '+x.missing.join('、'):''));
      const issues=group('冻结对象定位 · '+t.id,findings);issues.open=f.findings.some(x=>x.status!=='clear-for-declared-envelope');
      if (snapshot===current) for (const finding of f.findings.filter(x=>x.scope!=='unselected')) {
        const button=el('button','定位当前 BIM · '+finding.objectId,'button secondary');button.type='button';
        button.addEventListener('click',()=>locate(current,t.id,finding.objectId));issues.append(button);
      }
      details.append(el('p',where+'；要求净距 '+(f.requiredClearanceM*1000).toFixed(3)+' mm；所选 '+f.selectedCount+' / 已审 '+f.reviewedCount+'，同层已建模 '+f.modeledSameLevelCount),issues);
    }
    fragment.append(details,el('p','仅核对冻结交付任务。对象 ID 可用于查找原版模型；不得将冻结结果当作当前实时工作区、完整检修通道、专业签审或施工放行。','review-warning'));
  }
  if (difference) {
    const changes = el('section',undefined,'review-changes');
    const model = !previous.modelIncluded && !current.modelIncluded ? '两包均无来源模型' :
      difference.modelChanged ? '模型内容或交付范围有变化' : '模型内容相同';
    changes.append(el('h3','任务对比 · R'+difference.fromRevision+' → R'+difference.toRevision),
      el('p',model+'。按任务标识比较配置、输入、结果与执行状态，校审意见单列。'));
    if (difference.wholeBuildingChange) {
      const label={added:'新增',removed:'移除',changed:'变更',unchanged:'未变'}[difference.wholeBuildingChange];
      changes.append(el('p','结构附件'+label+'。请单独核对结构条件和复算结果，任务状态不涵盖此附件。'));
    }
    if (difference.roomCoordinationChange) {
      const labels={'receipt-only-after':'仅本版有凭据','receipt-only-before':'仅基准版有凭据',changed:'凭据内容变化',unchanged:'凭据内容相同'};
      changes.append(el('p','房间跨专业附件：'+labels[difference.roomCoordinationChange]+'。不以附件缺失推断专业成果删除，也不以凭据一致推断工程批准。'));
    }
    if(difference.drawingFamilyComparison){
      const f=difference.drawingFamilyComparison;
      const refusal={'missing-register':'缺可复算图册目录','missing-model':'缺来源模型','different-model-document':'模型文档不同','reversed-model-revision':'模型修订倒序','conflicting-model-revision':'同版模型内容冲突'};
      if(!f.comparable)changes.append(el('p','不能比较专业成果类别：'+(refusal[f.reason]??f.reason),'review-warning'));
      else {
        const status={missing:'缺项','reference-only':'仅参考',partial:'部分成果'};
        const change={changed:'凭据变化',unchanged:'凭据相同','scope-only-before':'仅基准版范围','scope-only-after':'仅本版范围'};
        const describe=r=>r?(status[r.status]??r.status)+'；当前任务 '+(r.tasks.map(t=>t.id+'（'+t.drawingIds.length+' 图）').join('、')||'无'):'未纳入本包范围';
        const details=group('逐类施工图成果差异',f.rows.map(r=>r.discipline+' / '+r.id+' · '+change[r.change]+'；原：'+describe(r.before)+'；现：'+describe(r.after)));
        details.open=true;changes.append(details,el('p','仅比较经重建的目录、任务输入/结果摘要与图纸身份；不等于图纸字节一致、整类完成、复用许可或签审。未选范围不是删除。','review-warning'));
      }
    }
    const roomEvidence=difference.roomEvidenceComparison;
    if(roomEvidence){
      const reasonLabels={'missing-room-receipt':'缺房间复算凭据','missing-model':'缺来源模型',
        'different-model-document':'模型文档不同','different-model-identity':'模型身份不同',
        'reversed-model-revision':'模型修订倒序','conflicting-model-revision':'同一模型修订内容冲突',
        'ambiguous-room-identity':'房间身份重复'};
      if(!roomEvidence.comparable)changes.append(el('p','房间逐项比对拒收：'+roomEvidence.reasons.map(r=>reasonLabels[r]??r).join('、'),'review-warning'));
      else {
        const labels={'receipt-only-after':'仅本版凭据','receipt-only-before':'仅基准版凭据',changed:'凭据变化',unchanged:'凭据相同'};
        const fields={apertures:'洞口与宿主证据',areaM2:'面积',geometryStatus:'几何状态',wallBinding:'墙体绑定',
          reviewOnlyIds:'待审对象',mechanicalDependencySHA256:'机电依赖摘要',mechanicalIssueCount:'机电问题数',mechanicalIssues:'机电补件明细',
          sensibleW:'显热负荷',requiredFlowM3S:'需求送风',loadTransferVerified:'荷载传递核查'};
        const value=(n,u)=>n===null||n===undefined?'未确认':String(n)+' '+u;
        const describe=r=>!r?'无本范围凭据':'显热 '+value(r.sensibleW,'W')+'；送风 '+value(r.requiredFlowM3S,'m³/s')+
          '；洞口 '+r.apertures.map(a=>a.openingId+' '+value(a.widthM,'m')+' × '+value(a.heightM,'m')).join('、');
        const items=roomEvidence.rooms.map(r=>r.levelId+' / '+r.spaceId+' · '+labels[r.change]+
          (r.changedFields.length?'；变化字段 '+r.changedFields.map(k=>fields[k]??k).join('、'):'')+
          '；原：'+describe(r.before)+'；现：'+describe(r.after)+
          '；原补件：'+issueList(r.beforeIssues)+'；现补件：'+issueList(r.afterIssues));
        const details=group('同一楼层与房间的冻结证据差异',items);details.open=true;
        changes.append(details,el('p','仅比较已接收的证据字段；缺项不是零，未选范围不代表删除，不计算跨条件数值差，也不据此认定无关任务可复用或已签审。','review-warning'));
      }
    }
    const before = new Map(previous.tasks.map(t=>[t.id,t])), after = new Map(current.tasks.map(t=>[t.id,t]));
    for (const [key,label] of [['changed','变更'],['added','新增'],['removed','移除'],['unchanged','摘要与状态不变']]) {
      const items = difference[key].map(id=>{
        const a=before.get(id), b=after.get(id);
        const reasons = key==='changed' ? [['requestSHA256','任务配置'],['inputSHA256','输入'],['resultSHA256','成果'],['status','执行状态']].filter(([prop])=>a[prop]!==b[prop]).map(([,name])=>name) : [];
        return (b??a).title+' · '+id+(reasons.length?'　'+reasons.join('、')+'发生变化':'');
      });
      const details=group(label,items);
      details.open = key!=='unchanged' && items.length>0 && items.length<=8;
      changes.append(details);
    }
    changes.append(group('上游变化影响核查',difference.dependencyImpacts.map(row => {
      const task = after.get(row.taskId);
      return task.title+' · '+row.taskId+'　上游 '+row.upstreamChangedIds.join('、')+' 发生变化'+
        (row.digestUnchanged?'；本任务摘要与状态虽未变，仍需核对依赖影响':'');
    })));
    changes.append(el('p','仅按已登记的前后版任务依赖追踪影响；摘要相同不代表未重算、无影响或可直接复用。'));
    if(difference.mappedPipeComparison){
      const b=difference.mappedPipeComparison,value=(n,u)=>n===null||n===undefined?'未确认':String(n)+' '+u;
      const reason={'missing-pipe-receipt':'缺管段复算凭据','missing-model':'缺来源模型','different-model-document':'模型文档不同','different-model-identity':'模型身份不同','reversed-model-revision':'模型修订倒序','conflicting-model-revision':'同版模型内容冲突','different-pipe-scope':'专业或计量范围不同','different-currency':'币种不同','different-object-coverage':'对象覆盖不同','different-system':'系统不同','different-price-basis':'价格或来源日期不同','different-known-coverage':'已知量价覆盖不同'};
      const items=b.rows.map(r=>r.objectId+' · '+({'unchanged':'凭据相同','changed':'凭据变化','receipt-only-before':'仅基准版凭据','receipt-only-after':'仅本版凭据'}[r.change])+'；长度差 '+value(r.quantityDeltaM,'m')+'；金额差 '+value(r.amountDelta,b.after?.currency??'')+(r.reasons.length?'；'+r.reasons.map(k=>reason[k]??k).join('、'):''));
      const details=group('同版管段量价差异',items);details.open=true;
      changes.append(details,el('p',b.comparable?'已知小计差 '+value(b.knownSubtotalDelta,b.after.currency)+'；缺价不计为零。':'不计算整体小计差：'+b.reasons.map(k=>reason[k]??k).join('、'),'review-warning'),el('p','仅比较已复算的所附直管段；全网预算、安装及配件、正式签审均未确认。','review-warning'));
    }
    if(difference.finishCostChanges?.length){
      const money=(value,currency)=>value===null?'未确认':String(value.toLocaleString('zh-CN',{maximumFractionDigits:6}))+' '+currency;
      const summary=s=>s?money(s.knownSubtotal,s.currency)+'（协调选定范围总额 '+money(s.coordinatedTotal,s.currency)+'）':'无原生计价凭据';
      const reasons={'missing-native-receipt':'缺原生复算凭据','missing-model':'缺来源模型',
        'different-model-document':'模型文档不同','different-model-identity':'模型身份不同','reversed-model-revision':'模型版本倒序',
        'conflicting-model-revision':'同一模型修订号对应不同内容','different-currency':'币种不同','different-conditions':'计量、价格或协调条件不同'};
      const items=difference.finishCostChanges.map(row=>row.taskId+' · 原 '+summary(row.before)+'；现 '+summary(row.after)+
        (row.comparable?'；已计价小计差 '+money(row.knownSubtotalDelta,row.after.currency)+'；协调选定范围差 '+money(row.coordinatedTotalDelta,row.after.currency):'；'+row.reasons.map(code=>reasons[code]??code).join('、')+'，不计算差额'));
      const costs=group('原生复算装修计价差异',items);costs.open=true;
      changes.append(costs,el('p','仅比较冻结任务的同币种、同声明计量与价格条件。未知价格或未完成协调的总额保留未确认；小计差不是全工程预算差，不作专业签审。','review-warning'));
    }
    changes.append(el('p','本版要求修改 '+previous.changeRequestCount+' → '+current.changeRequestCount+' 条，历史意见 '+previous.staleReviewCount+' → '+current.staleReviewCount+' 条。历史意见不自动计为已解决。'));
    const reviewLabels={'added':'新增记录','removed':'移除记录','record-changed':'记录内容变化','status-changed':'成果版本状态变化'};
    const describeReview = r => r ? [r.taskId,r.role,r.reviewer,r.decision==='accepted'?'记录接受':'要求修改',
      r.status==='current-record'?'对应本版成果':'历史成果',r.date,'成果 SHA-256 '+r.resultSHA256,r.note].join(' · ') : '无记录';
    const reviewDifferences=group('逐条校审记录差异',difference.reviewChanges.map(row=>
      reviewLabels[row.change]+' · '+row.id+'　原：'+describeReview(row.previous)+'　现：'+describeReview(row.current)));
    reviewDifferences.open=difference.reviewChanges.length>0 && difference.reviewChanges.length<=8;
    changes.append(reviewDifferences,el('p','移除、编辑或新增接受记录均不证明旧问题已经关闭；记录人身份及正式签审未经验证。'));
    fragment.append(changes);
  }
  fragment.append(el('h3','各专业还需处理什么'),
    el('p','按本次委托范围和任务统计。展开专业可核对依据、缺项和工具覆盖范围。'));
  const rows = [...current.disciplines].sort((a,b)=>Number(b.required)-Number(a.required)||b.taskCount-a.taskCount);
  for (const d of rows) {
    const card=el('details',undefined,'review-trade'), summary=el('summary');
    summary.append(el('strong', d.label+(d.required?'':' · 未选')),el('span','已有阶段结果 '+d.generatedCount+'/'+d.taskCount+'　图 '+d.drawingCount+'　计算书 '+d.calculationBookCount),
      el('span',d.nextAction,'review-next'));
    card.append(summary);
    if (d.issues.length) card.append(group('问题与提示',d.issues));
    if (d.missing.length) card.append(group('平台预设中尚无阶段结果的工具（按委托核实适用性）',d.missing));
    if (d.remainingScope.length) card.append(group('仍需专项核对的范围',d.remainingScope));
    const entries=current.tasks.filter(t=>t.discipline===d.id).map(t=>
      t.title+' · '+t.id+'　'+(t.generated?'已有阶段结果':'待处理')+'　图 '+t.drawingCount+'　要求修改 '+t.changeRequestCount+'　历史意见 '+t.staleReviewCount);
    if (entries.length) card.append(group('任务索引',entries));
    else card.append(el('p','本包未包含此专业的任务。'));
    fragment.append(card);
  }
  if (current.issues.length) fragment.append(group('全包问题与提示（含各专业）',current.issues));
  fragment.append(group('文件核对记录',[current,previous].filter(Boolean).map(r=>
    r.projectId+' · R'+r.revision+' · '+r.createdAt+' · ZIP SHA-256 '+r.archiveSHA256)));
  return fragment;
}

export function mountDeliveryReview(doc,download) {
  const get = key => doc.getElementById('review-'+key);
  const current=get('current'), previous=get('previous'), digest=get('digest'), check=get('check'),
    exported=get('exported'), save=get('report'), output=get('output'), status=get('status');
  let epoch=0, report=null, generated=null, usingExport=false;
  function actions(busy=false) {
    check.disabled=busy||!current.files.length;
    check.textContent=previous.files.length?'核查并比较两版':'核查交付包';
    exported.disabled=busy; exported.hidden=!generated; save.disabled=!report;
  }
  function reset() {
    epoch++; report=null; usingExport=false;
    output.replaceChildren(); status.textContent=''; status.removeAttribute('data-error'); actions();
  }
  function clear() {
    current.value=''; previous.value=''; digest.value=''; generated=null; reset();
  }
  current.addEventListener('change',reset); previous.addEventListener('change',reset); digest.addEventListener('input',reset);
  doc.addEventListener('tensorarchitect:project-context',clear);
  get('clear').addEventListener('click',clear);
  async function locate(snapshot,taskId,objectId,room=null) {
    const run=epoch;
    try {
      if(report?.current!==snapshot) return;
      const context=readPlatformProjectContext();
      const {maintenanceLocator,verifyMaintenanceLocator,locatorFragment}=await import('../core/project/maintenance-locator.js');
      const {loadProjectModel,prepareProjectNavigation}=await import('../core/project/browser-context.js');
      const {withPlatformProjectContext}=await import('../core/platform-project.js');
      const pin=room?(await import('../core/project/delivery-review.js')).roomActionLocator(snapshot,room.levelId,room.spaceId,room.issue):maintenanceLocator(snapshot,taskId,objectId);
      await verifyMaintenanceLocator(pin,context,await loadProjectModel(context.projectId));
      if(run!==epoch||report?.current!==snapshot)return;
      const href=withPlatformProjectContext(new URL('./bim.html',location.href),{projectId:pin.projectId,buildingDocumentId:pin.documentId});
      const target=new URL(href);target.hash=locatorFragment(pin);
      await prepareProjectNavigation(target.href);
      await verifyMaintenanceLocator(pin,readPlatformProjectContext(),await loadProjectModel(context.projectId));
      if(run!==epoch||report?.current!==snapshot)return;
      location.assign(target.href);
    } catch(error) { if(run===epoch){status.dataset.error='true';status.textContent=error.message??String(error);} }
  }
  async function inspect(useExport) {
    const input=useExport?generated:current.files[0], base=previous.files[0], expectedSHA256=digest.value.trim();
    reset(); if (!input) return;
    const run=epoch; usingExport=useExport; actions(true);
    try {
      const context=readPlatformProjectContext();
      const {reviewProductionDelivery,compareDeliveryReviews,STAGE_ARCHIVE_MAX_BYTES}=await import('../core/project/delivery-review.js');
      if (run!==epoch) return;
      async function read(file,label,sha='') {
        if ((file.size??file.byteLength)>STAGE_ARCHIVE_MAX_BYTES) throw new Error(label+'超过 128 MiB。');
        status.textContent='正在核对'+label+'中的项目、任务和文件…';
        return reviewProductionDelivery(file instanceof Uint8Array?file:new Uint8Array(await file.arrayBuffer()),
          {expectedProjectId:context.projectId,expectedSHA256:sha});
      }
      const now=await read(input,useExport?'刚生成的包':'本次交付包',expectedSHA256);
      if (run!==epoch) return;
      if (context.buildingDocumentId && now.modelDocumentId && now.modelDocumentId!==context.buildingDocumentId)
        throw new Error('本次交付包的模型与当前所选模型不同，请核对项目和模型。');
      const prior=base?await read(base,'基准包'):null;
      if (run!==epoch) return;
      const selected=readPlatformProjectContext();
      if (context.projectId!==selected.projectId||context.buildingDocumentId!==selected.buildingDocumentId)
        throw new Error('项目或模型已切换，请重新核查。');
      const result={current:now,previous:prior,difference:prior?compareDeliveryReviews(prior,now):null};
      output.replaceChildren(render(doc,result,locate));
      report=result;
      status.textContent=(useExport?'刚生成的包':'本次交付包')+(expectedSHA256?'与提供的摘要一致。':'已核对包内一致性，未核对外部摘要。')+
        (prior?'基准包已核对包内一致性。':'');
    } catch(error) {
      if (run!==epoch) return;
      status.dataset.error='true'; status.textContent=error.message??String(error);
    } finally { if (run===epoch) actions(); }
  }
  check.addEventListener('click',()=>inspect(false));
  exported.addEventListener('click',()=>inspect(true));
  save.addEventListener('click',()=>{
    if (report) download('delivery-review-'+report.current.archiveSHA256.slice(0,12)+'.json',JSON.stringify(report,null,2));
  });
  reset();
  return {
    invalidateExport(){generated=null;if(usingExport)reset();else exported.hidden=true;},
    setExport(bytes){generated=bytes;reset();},
  };
}
