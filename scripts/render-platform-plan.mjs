#!/usr/bin/env node
/** Deterministic human-readable view of the single platform planning manifest. */
import fs from 'node:fs';
import path from 'node:path';
const root=process.cwd();
const source='docs/planning/platform-plan.json';
const target='docs/planning/IMPLEMENTATION_MAP.md';
const args=process.argv.slice(2);
if(args.some(arg=>arg!=='--check')||args.length>1)throw new Error('Usage: node scripts/render-platform-plan.mjs [--check]');
const plan=JSON.parse(fs.readFileSync(path.join(root,source),'utf8'));
const cell=value=>String(value).replaceAll('|','\\|').replaceAll('\n',' ');
const fileLink=file=>`[${file}](../../${file})`;
const join=values=>values.map(cell).join('、')||'—';
const bullets=values=>values.map(value=>`- ${value}`).join('\n');
const area=new Map(plan.areas.map(item=>[item.id,item.title]));
const state={planned:'待实施 / 待验收','in-progress':'进行中',verified:'已有本工作包验收记录'};
const integration={'shared-subset':'局部共享，尚需项目级整合',isolated:'专项独立工作流',planned:'待建立'};
const lines=[
 '# 工程需求、已有能力与开发工作包',
 '',
 '> 自动生成自 [platform-plan.json](platform-plan.json)。修改机器清单后运行 `npm run plan:render`；当前产品架构和开发原则见 [总体规划](../PLATFORM_MASTER_PLAN.md)。',
 '',
 `盘点基线：\`${plan.baseline.sourceCommit}\` / v${plan.baseline.sourceVersion}，日期 ${plan.baseline.inspectedOn}。`,
 '',
 `清单包含 **${plan.requirements.length} 项工程需求、${plan.capabilities.length} 组能力、${plan.workPackages.length} 个工作包、${plan.scenarios.length} 个验收场景、${plan.routes.length} 个现有页面入口**。`,
 '',
 '## 状态口径',
 '',
 '能力的代码、测试和留存记录用于追溯盘点依据，不表示本轮重新执行或完成工程接收。工作包与场景状态描述本次规划的实施验收；已有专项验证不会自动将统一产品场景标为通过。治理检查仅验证契约，不认证科学结论、完整施工深度或线上部署。',
 '',
 '## 开发工作包总表',
 '',
 '| 工作包 | 优先级 | 工程目的 | 前置依赖 | 状态 |',
 '| --- | --- | --- | --- | --- |',
 ...plan.workPackages.map(w=>`| ${w.id} | ${w.priority} | ${cell(w.title)} | ${join(w.dependsOn)} | ${state[w.status]} |`),
 '',
 '## 工程需求矩阵',
 '',
 '| 需求 | 工程目标 | 验收要求 | 实施工作包 |',
 '| --- | --- | --- | --- |',
 ...plan.requirements.map(r=>`| ${r.id} | ${cell(r.title)} | ${r.acceptance.map(cell).join('；')} | ${join(plan.workPackages.filter(w=>w.requirements.includes(r.id)).map(w=>w.id))} |`),
 '',
 '## 已有能力与整合去向',
 '',
 ...plan.capabilities.flatMap(c=>[
  `### ${c.id}`, '', `**${c.title}**`, '',
  `归属：${area.get(c.area)}。实现：${c.implementation==='implemented-subset'?'已有明确范围的实现':'待实现'}。整合：${integration[c.integration]}。`, '',
  c.disposition, '',
  `需求：${join(c.requirements)}。后续工作包：${join(c.workPackages)}。`, '',
  '**适用边界与剩余工作**', '', bullets(c.limitations), '',
  '**代码与验证入口**', '',
  `代码：${c.codePaths.map(fileLink).join(' · ')||'待建立'}。`, '',
  `测试 / 留存证据：${c.evidencePaths.map(fileLink).join(' · ')||'待建立'}。`, '',
  c.evidenceScope==='introduced-by-this-planning-change'?'此项治理能力由本次规划改动新增；不是历史专业能力。':'以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。', ''
 ]),
 '## 工作包的交付与验收', '',
 ...plan.workPackages.flatMap(w=>[
  `### ${w.id}`, '', `**${w.title}** · ${w.priority} · ${state[w.status]}`, '',
  `依赖：${join(w.dependsOn)}。需求：${join(w.requirements)}。`, '',
  `复用能力：${join(w.capabilities)}。验收场景：${join(w.scenarios)}。`, '',
  '**应交付**', '', bullets(w.deliverables), '', '**验收条件**', '', bullets(w.acceptance), '',
  `可修改文件范围由机器清单中本工作包的 \`changeScopes\` 定义；新增范围先更新规划并说明工程目的。`, '',
  ...(w.evidencePaths?.length?[`本包验证记录：${w.evidencePaths.map(fileLink).join(' · ')}。`,'']:[])
 ]),
 '## 贯穿验收场景', '',
 ...plan.scenarios.flatMap(s=>[
  `### ${s.id}`, '', `**${s.title}** · ${s.status==='verified'?'已执行本场景验证':'待实施 / 待执行验收'}`, '',
  `关联需求：${join(s.requirements)}。`, '', bullets(s.acceptance), '',
  `本场景执行证据：${s.evidencePaths.map(fileLink).join(' · ')||'尚未登记；现有专项记录不能代替本场景实际执行'}。`, ''
 ]),
 '## 当前页面的迁移归属', '',
 '| 当前入口 | 目标区域 | 工作包 | 迁移动作 |',
 '| --- | --- | --- | --- |',
 ...plan.routes.map(r=>`| ${fileLink(r.path)} | ${area.get(r.targetArea)} | ${r.workPackage} | ${cell(r.migration)} |`),
 '', '## 开发约束', '',
 ...plan.rules.map(r=>`- **${r.id}**：${r.text}`), ''
];
const output=lines.join('\n');
const targetPath=path.join(root,target);
if(args.includes('--check')){
 if(!fs.existsSync(targetPath)||fs.readFileSync(targetPath,'utf8')!==output){console.error(`${target} is stale; run npm run plan:render`);process.exitCode=1;}
 else console.log('Platform planning map matches its manifest.');
}else{fs.mkdirSync(path.dirname(targetPath),{recursive:true});fs.writeFileSync(targetPath,output);console.log(`Rendered ${target}`);}
