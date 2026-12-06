/** Pure, escaped report rendering. This module never reads or changes the DOM. */
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const list = value => Array.isArray(value) ? value : [];
const finite = value => typeof value === 'number' && Number.isFinite(value);
const number = (value, digits=3) => finite(value) ? (Math.abs(value) >= 1e7 || Math.abs(value) > 0 && Math.abs(value) < 10 ** -digits ? value.toExponential(3) : value.toLocaleString('zh-CN', {maximumFractionDigits:digits})) : '—';
const scaled = (value, scale=1, digits=3) => number(finite(value) ? value * scale : null, digits);
const states = {
  solved:['已求解','ok'], converged:['已收敛','ok'], calculated:['已计算','ok'], passed:['所列要求通过','ok'], pass:['通过','ok'], current:['源几何一致','ok'],
  failed:['存在不通过项','bad'], fail:['不通过','bad'], invalid:['输入无效','bad'], 'not-converged':['未收敛','bad'], stale:['源几何已变化','bad'], overdue:['已逾期','bad'],
  'requires-review':['需要复核','warn'], incomplete:['信息未完整','warn'], 'analytical-overrides':['分析几何已手工覆写','warn'], 'unverified-association':['来源尚未核实','warn'],
  'not-configured':['尚未配置','muted'], 'not-applicable':['不适用','muted'], 'independent-analysis':['独立分析输入','muted'], 'not-scheduled':['未建立维护日期','warn'], 'due-today':['今日应维护','warn'], scheduled:['已排期','ok'],
  priced:['已计价','ok'], 'not-started':['未开始','muted'], 'in-progress':['进行中','warn'], complete:['已完成','ok'],
  connected:['已连通','ok'], disconnected:['未连通','bad'],
};
const badge = status => {const [label,style] = Object.hasOwn(states,status) ? states[status] : [status || '暂无结果','muted'];return `<span class="eng-badge eng-${style}">${esc(label)}</span>`;};
const note = text => `<p class="eng-note">${esc(text)}</p>`;
const empty = text => `<p class="eng-empty">${esc(text)}</p>`;
const metric = (label,value,unit='') => `<div class="eng-metric"><span>${esc(label)}</span><strong>${esc(value)}${unit?` <small>${esc(unit)}</small>`:''}</strong></div>`;
const diagnostics = values => list(values).length ? `<ul class="eng-diagnostics">${list(values).map(d=>`<li>${esc(typeof d === 'string' ? d : d.message)}${list(d?.objectIds).length?` <small>${esc(d.objectIds.join('、'))}</small>`:''}</li>`).join('')}</ul>` : '';
const table = (headers, rows, limit=100) => !rows.length ? empty('暂无明细。') : `<div class="eng-table-wrap"><table><thead><tr>${headers.map(h=>`<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.slice(0,limit).map(row=>`<tr>${row.map(cell=>`<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${rows.length>limit?note(`此处展示前 ${limit} 行，共 ${rows.length} 行；完整明细保留在报告数据中。`):''}`;
const section = (title,status,body) => `<section class="eng-section"><header><h3>${esc(title)}</h3>${badge(status)}</header>${body}</section>`;
const date = value => value ? esc(String(value).slice(0,10)) : '—';
const unavailable = report => !report || ['stale','invalid','not-configured'].includes(report.status);
const association = report => report?.modelAssociation ? `<div class="eng-association">${badge(report.modelAssociation.status)} <span>源版本 ${esc(report.modelAssociation.sourceRevision??'未记录')} · 当前版本 ${esc(report.modelAssociation.currentRevision??'未记录')}</span></div>` : '';
const point2 = value => Array.isArray(value) && finite(value[0]) && finite(value[1]);

function fitCoordinates(points, width=800, height=260, padding=36) {
  if (!points.length || points.some(p=>!point2(p))) return null;
  const minX=Math.min(...points.map(p=>p[0])), maxX=Math.max(...points.map(p=>p[0])), minY=Math.min(...points.map(p=>p[1])), maxY=Math.max(...points.map(p=>p[1]));
  const spanX=Math.max(maxX-minX,1e-5), spanY=Math.max(maxY-minY,1e-5), scale=Math.min((width-2*padding)/spanX,(height-2*padding)/spanY);
  return p=>[(width-spanX*scale)/2+(p[0]-minX)*scale,height-(height-spanY*scale)/2-(p[1]-minY)*scale];
}
const coordinate = value => finite(value) ? value.toFixed(3) : '0';
const polyline = (points, map, color, dashed=false, width=2) => `<polyline points="${points.map(p=>map(p).map(coordinate).join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}"${dashed?' stroke-dasharray="6 4"':''} stroke-linecap="round" stroke-linejoin="round"/>`;

function structuralFigure(report) {
  const members=list(report.members).filter(m=>list(m.samples).length>1), samples=members.flatMap(m=>m.samples).filter(s=>[s.a,s.b,s.ux,s.uy].every(finite));
  if(!samples.length)return empty('没有可绘制的位移采样点。');
  const span=Math.max(Math.max(...samples.map(s=>s.a))-Math.min(...samples.map(s=>s.a)),Math.max(...samples.map(s=>s.b))-Math.min(...samples.map(s=>s.b)),1);
  const maxU=Math.max(...samples.map(s=>Math.hypot(s.ux,s.uy))), exaggeration=maxU>0?Math.max(1,Math.min(1e6,span*.12/maxU)):1;
  const points=samples.flatMap(s=>[[s.a,s.b],[s.a+s.ux*exaggeration,s.b+s.uy*exaggeration]]), map=fitCoordinates(points);if(!map)return '';
  const lines=members.map(member=>{const s=member.samples.filter(s=>[s.a,s.b,s.ux,s.uy].every(finite));return `<g><title>${esc(member.name||member.id)}</title>${polyline(s.map(s=>[s.a,s.b]),map,'#94a3b8',true)}${polyline(s.map(s=>[s.a+s.ux*exaggeration,s.b+s.uy*exaggeration]),map,'#07966b',false,2.5)}</g>`;}).join('');
  const nodes=list(report.nodes).filter(n=>[n.x,n.y].every(finite)).map(n=>{const p=map([n.x,n.y]);return `<g><circle cx="${coordinate(p[0])}" cy="${coordinate(p[1])}" r="${list(n.restraints).some(Boolean)?5:3}" fill="${list(n.restraints).some(Boolean)?'#1e293b':'#94a3b8'}"/><text x="${coordinate(p[0]+7)}" y="${coordinate(p[1]-8)}" fill="#334155" font-size="11">${esc(n.name||n.id)}</text></g>`;}).join('');
  return `<figure class="eng-figure"><svg viewBox="0 0 800 260" role="img" aria-label="二维结构分析模型的原形与放大变形">${lines}${nodes}</svg><figcaption>灰色虚线：分析原形；绿色：采样变形。位移显示放大 ${esc(number(exaggeration,2))} 倍；分析平面 ${esc(report.plane)}，坐标单位 m。仅表示当前分析输入。</figcaption></figure>`;
}

function renderStructure(report) {
  if(unavailable(report))return section('结构分析',report?.status,association(report)+diagnostics(report?.diagnostics)+empty(report?.status==='stale'?'源 BIM 几何已变化，请重新提取分析模型；未展示旧位移或内力。':'设置节点、杆件、材料、截面、约束和荷载后，可求解二维线弹性框架。'));
  const nodes=list(report.nodes), members=list(report.members), residual=report.residuals??{}, equilibrium=residual.globalEquilibrium??{};
  const peaks=member=>list(member.samples).reduce((r,s)=>({n:Math.max(r.n,Math.abs(s.axialForce??0)),v:Math.max(r.v,Math.abs(s.shear??0)),m:Math.max(r.m,Math.abs(s.moment??0))}),{n:0,v:0,m:0});
  return section('结构分析',report.status,association(report)+`<div class="eng-metrics">${metric('采样最大位移',scaled(report.maxDisplacement,1000),'mm')}${metric('自由自由度相对残差',number(residual.relativeFreeDof,6))}${metric('全局 ΣFx / ΣFy',`${number(equilibrium.fx,6)} / ${number(equilibrium.fy,6)}`,'N')}${metric('全局 ΣM',number(equilibrium.moment,6),'N·m')}</div>`+structuralFigure(report)+
    table(['节点','Ux / Uy · mm','转角 · rad','约束 Ux / Uy / Rz','反力 Fx / Fy · kN','反力矩 · kN·m'],nodes.map(n=>[esc(n.name||n.id),`${scaled(n.ux,1000)} / ${scaled(n.uy,1000)}`,number(n.rotation,6),list(n.restraints).map(v=>v?'固定':'自由').join(' / '),`${scaled(n.reactions?.[0],.001)} / ${scaled(n.reactions?.[1],.001)}`,scaled(n.reactions?.[2],.001)]))+
    table(['杆件 / BIM 构件','长度 · m','采样 |N|max · kN','采样 |V|max · kN','采样 |M|max · kN·m','采样最大正应力 · MPa'],members.map(m=>{const p=peaks(m);return [esc(m.name||m.id)+(m.objectId?`<small>${esc(m.objectId)}</small>`:''),number(m.length),scaled(p.n,.001),scaled(p.v,.001),scaled(p.m,.001),scaled(m.maxNormalStress,1e-6)];}))+
    note('内力和位移来自 Euler–Bernoulli 二维线弹性框架。采样最大值不等同于连续极值；未计算屈曲、塑性、三维稳定或配筋。')+diagnostics(report.assumptions)+diagnostics(report.diagnostics));
}

function renderMep(report) {
  if(unavailable(report))return section('机电流体网络',report?.status,association(report)+diagnostics(report?.diagnostics)+empty(report?.status==='stale'?'源管线几何已变化，请重新提取网络；未展示旧流量。':'提取管道或风管端点，并设置压力边界、需求流量和阻力参数。'));
  const residual=report.residuals??{}, regimes={laminar:'层流',turbulent:'湍流',transition:'过渡区', 'transition-review':'过渡区待复核',linear:'线性阻力',quadratic:'平方阻力',fixed:'指定摩阻系数'};
  return section('机电流体网络',report.status,association(report)+`<div class="eng-metrics">${metric('连续方程最大残差',scaled(residual.continuityM3s,1000,6),'L/s')}${metric('能量方程最大残差',number(residual.energyPa,6),'Pa')}${metric('迭代次数',number(report.iterations,0))}</div>`+
    table(['节点','边界','表压 · kPa','需求 · L/s','压力边界供给 · L/s','连续残差 · L/s'],list(report.nodes).map(n=>[esc(n.name||n.id),n.boundary?'固定压力':'未知压力',scaled(n.pressure,.001),scaled(n.demand,1000),n.boundary?scaled(n.boundarySupply,1000):'—',scaled(n.continuityResidual,1000,6)]))+
    table(['管段 / BIM 构件','方向','流量 · L/s','速度 · m/s','Re / 流态','Darcy f','能量残差 · Pa'],list(report.edges).map(e=>[esc(e.id)+(e.objectId?`<small>${esc(e.objectId)}</small>`:''),esc(`${e.from} → ${e.to}`),scaled(e.flow,1000),number(e.velocity),`${number(e.reynolds,0)} / ${esc(regimes[e.regime]||e.regime||'未分类')}`,number(e.frictionFactor,6),number(e.pressureResidual,6)]))+
    note('流量正号沿表中方向，负号表示反向；固定压力节点由边界供给平衡。模型采用稳态、恒温、不可压缩假设，不含瞬变或压力相关需求。')+diagnostics(report.assumptions)+diagnostics(report.diagnostics));
}

function renderInformation(report) {
  const summary=report?.summary??{}, failed=list(report?.results).filter(r=>r.status==='fail');
  return section('信息要求 · IDS 子集',report?.status,`<div class="eng-metrics">${metric('规则数',number(summary.rules,0))}${metric('通过 / 不通过',`${number(summary.passed,0)} / ${number(summary.failed,0)}`)}${metric('不适用',number(summary.notApplicable,0))}</div>`+
    (failed.length?table(['规则 / 构件','要求','实际值','期望值','原因'],failed.map(r=>[`${esc(r.ruleName||r.ruleId)}<small>${esc(r.objectId||'没有适用构件')}</small>`,esc([r.propertySet,r.name].filter(Boolean).join('.')),esc(r.actual===null||r.actual===undefined?'缺失':JSON.stringify(r.actual)),esc(r.expected===undefined?'—':JSON.stringify(r.expected)),esc(r.reason)+(r.expectedDataType?`<small>类型 ${esc(r.actualDataType||'未知')} → ${esc(r.expectedDataType)}</small>`:'')])):empty(report?.status==='not-configured'||!report?'尚未建立项目的信息要求。':'未发现不通过的信息项。'))+
    note('此处核对已实现的属性、固定属性、材料及分类信息规则；几何和法规符合性未由 IDS 信息检查判定。'));
}

function ganttFigure(schedule) {
  const tasks=list(schedule.tasks).filter(t=>[t.earlyStart,t.earlyFinish].every(finite)).slice(0,60);if(!tasks.length)return '';
  const duration=Math.max(schedule.durationDays||0,...tasks.map(t=>t.earlyFinish),1), left=205, width=800, chartWidth=width-left-26,height=tasks.length*30+42, x=day=>left+day/duration*chartWidth;
  const ticks=Array.from({length:6},(_,i)=>{const d=duration*i/5,p=x(d);return `<line x1="${coordinate(p)}" y1="25" x2="${coordinate(p)}" y2="${height-6}" stroke="#e2e8f0"/><text x="${coordinate(p)}" y="16" text-anchor="middle" fill="#64748b" font-size="10">${esc(number(d,1))} 天</text>`;}).join('');
  const bars=tasks.map((t,i)=>{const y=32+i*30,w=Math.max(2,x(t.earlyFinish)-x(t.earlyStart)),percent=finite(t.percentComplete)?Math.max(0,Math.min(100,t.percentComplete)):0;return `<g><title>${esc(t.name||t.id)}：${esc(number(t.earlyStart))}–${esc(number(t.earlyFinish))} 天，完成 ${esc(number(percent))}%</title><text x="5" y="${y+13}" fill="#334155" font-size="11">${esc(String(t.name||t.id).slice(0,22))}</text><rect x="${coordinate(x(t.earlyStart))}" y="${y}" width="${coordinate(w)}" height="18" rx="3" fill="${t.critical?'#fecaca':'#bfdbfe'}"/><rect x="${coordinate(x(t.earlyStart))}" y="${y+11}" width="${coordinate(w*percent/100)}" height="7" rx="2" fill="${t.critical?'#be123c':'#1d4ed8'}"/></g>`;}).join('');
  return `<figure class="eng-figure"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="关键路径施工甘特图">${ticks}${bars}</svg><figcaption>红色：零总时差关键任务；蓝色：非关键任务；下方深色条：人工记录的实际完成率。横轴为开始后的日历天。</figcaption></figure>${list(schedule.tasks).length>60?note('甘特图显示前 60 个任务；下表与报告保留其余任务。'):''}`;
}

function renderLifecycle(report) {
  if(!report||report.status==='invalid')return section('施工计划、成本与资产',report?.status,diagnostics(report?.diagnostics)+empty('尚无可用的生命周期结果。'));
  const schedule=report.schedule??{},cost=report.cost??{},assets=report.assets??{};
  return section('4D 施工计划',schedule.status,`<div class="eng-metrics">${metric('计划总工期',number(schedule.durationDays),'日历天')}${metric('开始 / 完成',`${String(schedule.startDate??'—').slice(0,10)} / ${String(schedule.finishAt??'—').slice(0,10)}`)}${metric('状态观察日期',String(schedule.atDate??'—').slice(0,10))}</div>`+
    (list(schedule.tasks).length?ganttFigure(schedule)+`<p class="eng-note">关键任务：${esc(list(schedule.criticalTaskIds).join('、')||'无')}</p>${list(schedule.criticalPaths).map((path,i)=>`<p class="eng-note">关键路径 ${i+1}：${esc(list(path).join(' → '))}</p>`).join('')}${schedule.criticalPathsTruncated?note('关键路径超过 32 条，此处列出前 32 条；完整关键依赖边保留在报告中。'):''}`+table(['任务','日期','总时差 · 天','计划状态','实际完成率 / 状态','关联构件数'],list(schedule.tasks).map(t=>[`${esc(t.name||t.id)}${t.critical?' <span class="eng-badge eng-bad">关键</span>':''}`,`${date(t.startAt)} – ${date(t.finishAt)}`,number(t.totalFloatDays),badge(t.plannedState),`${number(t.percentComplete)}% ${badge(t.actualState)}`,number(list(t.objectIds).length,0)])):empty('尚未添加施工任务和先后关系。'))+diagnostics(schedule.limitations))+
    section('5D 工程清单与成本',cost.status,(list(cost.totals).length?`<div class="eng-metrics">${cost.totals.map(t=>metric(`${t.currency} · 已知金额`,number(t.knownCost,2),t.complete?'完整清单合计':`${t.unpricedCount} 行未计价`)).join('')}</div>`:empty('尚未建立工程清单。'))+
      table(['清单项','数量来源','计价数量 / 单位','单价','金额','状态'],list(cost.rows).map(r=>[esc(r.name||r.id),esc(({manual:'手工',count:'构件数量',length:'模型长度',area:'模型面积',netVolume:'模型净体积',mass:'模型质量'})[r.quantitySource]||r.quantitySource),`${number(r.calculatedQuantity)} ${esc(r.unit)}`,r.unitRate===null||r.unitRate===undefined?'待录入':`${number(r.unitRate,2)} ${esc(r.currency)}`,r.cost===null||r.cost===undefined?'未知':`${number(r.cost,2)} ${esc(r.currency)}`,badge(r.status)+(list(r.missingObjectIds).length?`<small>缺失构件：${esc(r.missingObjectIds.join('、'))}</small>`:'')]))+
      note('未知数量或单价保留为未知；已知金额不能代替未完整清单的预算总价。不同币种分别合计。'))+
    section('设备资产与维护',assets.status,`<p class="eng-note">维护状态截至 ${date(assets.date)}；逾期 ${number(assets.summary?.overdue,0)} 项，今日到期 ${number(assets.summary?.dueToday,0)} 项。</p>`+
      table(['设备 / 构件','资产编号','最近已完成维护','下次维护','剩余天数','状态'],list(assets.assets).map(a=>[`${esc(a.name||a.id)}<small>${esc(a.objectId)}</small>`,esc(a.equipmentTag),date(a.lastRecordedService),date(a.nextServiceDate),number(a.daysUntilService,0),badge(a.maintenanceState)])));
}

function spatialFigure(report) {
  const edges=list(report.edges), nodes=list(report.nodes), elevations=new Map();
  for(const n of nodes)if(finite(n.position?.[2]))elevations.set(n.levelId,n.position[2]);
  if(!elevations.size)for(const e of edges)if(list(e.path).length>1&&e.path.every(p=>finite(p?.[2])&&Math.abs(p[2]-e.path[0][2])<1e-7))elevations.set(`标高 ${number(e.path[0][2])} m`,e.path[0][2]);
  const used=new Set(list(report.routes).filter(r=>r.reachable).flatMap(r=>list(r.edgeIds)));
  return `<div class="eng-floor-grid">${[...elevations].slice(0,8).map(([level,z])=>{const floorEdges=edges.filter(e=>list(e.path).length>1&&e.path.every(p=>point2(p)&&Math.abs(p[2]-z)<1e-7)),floorNodes=nodes.filter(n=>n.levelId===level&&point2(n.position)),points=[...floorEdges.flatMap(e=>e.path),...floorNodes.map(n=>n.position)],map=fitCoordinates(points,480,250,25);if(!map)return '';const lines=floorEdges.map(e=>`<g><title>${esc(e.id)}</title>${polyline(e.path,map,e.kind==='door'?'#7c3aed':used.has(e.id)?'#059669':'#cbd5e1',false,e.kind==='door'?4:2)}</g>`).join(''),dots=floorNodes.filter(n=>n.kind==='start'||n.kind==='exit').map(n=>{const p=map(n.position);return `<g><title>${esc(n.name||n.id)}</title><circle cx="${coordinate(p[0])}" cy="${coordinate(p[1])}" r="4" fill="${n.kind==='exit'?'#dc2626':'#2563eb'}"/></g>`;}).join('');return `<figure class="eng-figure"><svg viewBox="0 0 480 250" role="img" aria-label="${esc(level)} 平面路径图">${lines}${dots}</svg><figcaption>${esc(level)} · 标高 ${number(z)} m；绿色已选路径，紫色门洞，蓝色起点，红色外侧出口。</figcaption></figure>`;}).join('')}</div>${elevations.size>8?note('平面路径图显示前 8 个楼层；其余路线保留在明细中。'):''}`;
}

function stairFigure(stair) {
  const path=list(stair.path);if(path.length<2||!path.every(p=>point2(p)&&finite(p[2])))return '';
  let horizontal=0;const unfolded=path.map((p,i)=>{if(i)horizontal+=Math.hypot(p[0]-path[i-1][0],p[1]-path[i-1][1]);return [horizontal,p[2]];}),map=fitCoordinates(unfolded,480,220,25);if(!map)return '';
  return `<figure class="eng-figure"><svg viewBox="0 0 480 220" role="img" aria-label="${esc(stair.id)} 逐级楼梯路线展开">${polyline(unfolded,map,'#ea580c',false,2.5)}</svg><figcaption>${esc(stair.fromLevelId)} → ${esc(stair.toLevelId)} · ${esc(stair.kind==='half-turn'?'双跑折返':'直跑')}。横轴为平面行走累距，纵轴为标高；保留实际踏面、踢面和平台的折线。</figcaption></figure>`;
}

function renderSpatial(report) {
  if(unavailable(report))return section('空间连通与项目阈值',report?.status,diagnostics(report?.diagnostics)+empty(report?.status==='stale'?'空间、门或楼梯来源发生变化，请重新构建路线。':'选择真实外门作为出口，并明确录入阈值、依据来源、适用地区和日期。'));
  const routes=list(report.routes),results=list(report.results),nodeMap=new Map(list(report.nodes).map(n=>[n.id,n])),unreachable=routes.filter(r=>!r.reachable),sources=[...new Map(results.map(r=>[`${r.source}|${r.region}|${r.effectiveDate}`,r])).values()];
  return section('空间连通与项目阈值',report.status,`<div class="eng-metrics">${metric('指定起点 / 已连通',`${number(report.summary?.starts,0)} / ${number(report.summary?.reachable,0)}`)}${metric('要求通过 / 不通过',`${number(report.summary?.passed,0)} / ${number(report.summary?.failed,0)}`)}</div>`+
    (unreachable.length?`<p class="eng-alert">未连通空间：${esc(unreachable.map(r=>`${r.levelId||nodeMap.get(r.startId)?.levelId||'楼层未记录'} · ${r.name||r.spaceId}`).join('；'))}</p>`:'')+spatialFigure(report)+
    table(['起点 / 楼层','至指定出口距离 · m','出口','连通状态'],routes.map(r=>[`${esc(r.name||r.startId)}<small>${esc(r.levelId||nodeMap.get(r.startId)?.levelId||'')}</small>`,number(r.distance),esc(r.exitId||'未到达'),badge(r.reachable?'connected':'disconnected')]))+
    (list(report.stairs).length?`<h4>已核实几何的跨层楼梯</h4><div class="eng-floor-grid">${report.stairs.slice(0,8).map(stairFigure).join('')}</div>`+table(['楼梯 / 连接楼层','级数 / 踏高 · m','踏深 / 净宽 · m','几何净高 · m','实际板洞宿主','折线长度 · m'],report.stairs.map(s=>[`${esc(s.id)}<small>${esc(s.fromLevelId)} → ${esc(s.toLevelId)}</small>`,`${number(s.riserCount,0)} / ${number(s.riserHeight,4)}`,`${number(s.treadDepth)} / ${number(s.clearWidth)}`,number(s.headroom),`${esc(s.slabId)}<small>${esc(s.openingId)}</small>`,number(s.length)]))+note('楼梯距离按逐级踏面、踢面与平台折线相加；只对用户录入的指标阈值判定，不替代规范规定的量距方法。'):'')+
    table(['项目要求 / 构件','实际 · m','阈值 · m','结果','判定依据'],results.map(r=>[`${esc(r.requirementName||r.requirementId)}<small>${esc(r.objectId||r.edgeId||r.startId)}</small>`,number(r.actual),number(r.threshold),badge(r.status),esc(r.reason)]))+
    (sources.length?`<h4>规则来源</h4>${table(['来源','适用地区 / 项目','生效日期'],sources.map(s=>[esc(s.source),esc(s.region),date(s.effectiveDate)]))}`:'')+
    diagnostics(report.diagnostics)+diagnostics(report.limitations));
}

const styles = `<style>
.eng-results{--eng-ink:#0f172a;--eng-muted:#64748b;color:var(--eng-ink);font:14px/1.6 system-ui,sans-serif}.eng-results *{box-sizing:border-box}.eng-results .eng-section{border:1px solid #dce3ec;border-radius:12px;padding:18px;margin:16px 0;background:#fff}.eng-results header{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px}.eng-results h3{margin:0;font-size:17px}.eng-results h4{margin:16px 0 8px}.eng-results .eng-badge{display:inline-block;border-radius:20px;padding:2px 9px;font-size:12px;white-space:nowrap}.eng-results .eng-ok{background:#dcfce7;color:#166534}.eng-results .eng-bad{background:#ffe4e6;color:#9f1239}.eng-results .eng-warn{background:#fef3c7;color:#92400e}.eng-results .eng-muted{background:#f1f5f9;color:#475569}.eng-results .eng-note,.eng-results .eng-association,.eng-results figcaption{color:var(--eng-muted);font-size:12px}.eng-results .eng-note{margin:10px 0}.eng-results .eng-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:12px 0}.eng-results .eng-metric{border-radius:8px;background:#f8fafc;padding:10px 12px;overflow-wrap:anywhere}.eng-results .eng-metric>span{display:block;color:var(--eng-muted);font-size:12px}.eng-results .eng-metric strong{font-size:17px}.eng-results small{font-size:11px;font-weight:400}.eng-results td small{display:block;color:var(--eng-muted)}.eng-results .eng-table-wrap{overflow:auto;border:1px solid #e2e8f0;border-radius:7px;margin:12px 0}.eng-results table{border-collapse:collapse;width:100%;font-size:12px}.eng-results th,.eng-results td{padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:left;vertical-align:top;min-width:72px;overflow-wrap:anywhere}.eng-results th{background:#f8fafc;white-space:nowrap;color:#475569}.eng-results tr:last-child td{border-bottom:0}.eng-results .eng-figure{margin:12px 0;padding:10px;border:1px solid #e2e8f0;border-radius:8px;background:#fff}.eng-results svg{display:block;width:100%;height:auto}.eng-results figcaption{margin-top:6px}.eng-results .eng-empty{padding:12px;background:#f8fafc;border-radius:8px;color:#64748b}.eng-results .eng-diagnostics{padding-left:20px;font-size:12px;color:#475569}.eng-results .eng-diagnostics li{margin:4px 0;overflow-wrap:anywhere}.eng-results .eng-alert{padding:10px 12px;background:#fff1f2;border-left:3px solid #e11d48;color:#9f1239;font-size:12px}.eng-results .eng-floor-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}.eng-results .eng-floor-grid .eng-figure{margin:0}@media(max-width:600px){.eng-results .eng-section{padding:12px}.eng-results .eng-metrics{grid-template-columns:1fr 1fr}.eng-results .eng-metric strong{font-size:15px}}
</style>`;

export function renderEngineeringResults(report, {section: selectedSection} = {}) {
  if(!report || typeof report !== 'object')return `<div class="eng-results">${styles}${empty('尚无工程报告。请先建立工程数据，再运行计算与检查。')}</div>`;
  const renderers={structure:renderStructure,mep:renderMep,information:renderInformation,spatial:renderSpatial,lifecycle:renderLifecycle};
  if(selectedSection!==undefined&&!Object.hasOwn(renderers,selectedSection))throw new RangeError('未知工程结果分类 '+selectedSection);
  const keys=selectedSection?[selectedSection]:Object.keys(renderers);
  return `<div class="eng-results">${styles}<p class="eng-note">项目 ${esc(report.projectId??'未记录')} · 版本 ${esc(report.projectRevision??'未记录')}。以下结果仅对应明确列出的输入、计算范围和项目要求。</p>${keys.map(key=>renderers[key](report[key])).join('')}</div>`;
}
