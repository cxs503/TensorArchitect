/** Run from the repository root with the current project dossier and its original city files. */
import path from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {executeAgentTool} from '../../../../dist/core/agent-tool-catalog.js';
const [dossierPath,boundaryPath,trailsPath,planPath,output]=process.argv.slice(2);
if (!output) throw new Error('run-study.mjs dossier.json lincoln-boundary.json lincoln-trails.json design-plan.json new-output-directory');
const root=fileURLToPath(new URL('../../../../',import.meta.url));
const dossier=JSON.parse(await readFile(dossierPath,'utf8'));
if (!dossier.brief?.trim()) throw new Error('请在项目中保存步道比较任务书。');
async function pick(filename,objectIds){
  const docs=dossier.documents.filter(d=>d.originalName===path.basename(filename));
  if (docs.length!==1) throw new Error('原项目中未找到唯一匹配原件：'+path.basename(filename));
  return {documentId:docs[0].id,objectIds,text:await readFile(filename,'utf8')};
}
const planText=await readFile(planPath,'utf8');
const [planDoc,...otherDocs]=dossier.documents.filter(d=>d.originalName===path.basename(planPath));
if (!planDoc || otherDocs.length || createHash('sha256').update(planText).digest('hex')!==planDoc.sha256)
  throw new Error('设计任务必须来自档案中已登记的原件。');
const plan=JSON.parse(planText);
if (plan.format!=='tensorarchitect-park-trail-study' || plan.version!==1 || plan.goal!==dossier.brief ||
    !Array.isArray(plan.options) || !plan.options.length || plan.options.length>12 ||
    !Number.isFinite(plan.minimumDesignWidthM) || plan.minimumDesignWidthM<=0 || plan.minimumDesignWidthM>20 ||
    !Array.isArray(plan.trailObjectIds) || new Set(plan.options.map(o=>o.id)).size!==plan.options.length)
  throw new Error('任务书、设计条件或方案编号无效。');
for(const o of plan.options) {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,20}$/.test(o.id) || !Array.isArray(o.selectedObjectIds) ||
      !o.selectedObjectIds.length || o.selectedObjectIds.some(id=>!plan.trailObjectIds.includes(id)) ||
      !Number.isFinite(o.widthM) || o.widthM<0.1 || o.widthM>20) throw new Error('方案路段、宽度或标识不匹配。');
}
const intake=await executeAgentTool('scene.import.park-gis',{dossier,projectId:dossier.id,sourceRevision:dossier.sourceRevision,
  boundary:await pick(boundaryPath,[plan.boundaryObjectId]),trails:await pick(trailsPath,plan.trailObjectIds),widthM:plan.initialDesignWidthM});
const source=await readFile(new URL('trail-design.mjs',import.meta.url),'utf8');
const codeHash=createHash('sha256').update(source).digest('hex');
const inputSchema={type:'object',additionalProperties:false,required:['sceneJSON','selected','widthM','option'],properties:{
  sceneJSON:{type:'string',maxLength:120000},selected:{type:'array',minItems:1,maxItems:500,items:{type:'string',maxLength:80}},
  widthM:{type:'number',minimum:0.1,maximum:20},option:{type:'string',minLength:1,maxLength:50}}};
await mkdir(output);
const save=(name,v)=>writeFile(path.join(output,name),typeof v==='string'?v:JSON.stringify(v,null,2)+'\n');
await save('intake.json',intake);
await save('module.json',{name:'项目步道路段宽度设计',version:1,source,codeHash,inputSchema});
const requirements={intent:dossier.brief,criteria:[{id:'inventory',type:'object-count',kind:'trail',min:plan.trailObjectIds.length,max:plan.trailObjectIds.length},
  {id:'boundary',type:'within-site',kind:'trail'},{id:'required-width',type:'path-width',kind:'trail',min:plan.minimumDesignWidthM}],
  manualChecks:['现场有效净宽、纵横坡、排水、树木影响与专业接收均待核实。']};
await save('requirements.json',requirements);
const records=[];
for (const {id:option,widthM,selectedObjectIds} of plan.options) {
  const selected=selectedObjectIds.map(id=>'trail-'+id);
  const input={sceneJSON:JSON.stringify(intake.scene),selected,widthM,option};
  await save(option+'-input.json',input);
  const file=name=>path.join(output,name);
  const args=[path.join(root,'scripts/agent-tools.mjs'),'run-module','--trusted-local','--bundle',file('module.json'),
    '--input',file(option+'-input.json'),'--requirements',file('requirements.json'),'--output',file(option+'-result.json')];
  let exit=0;
  try { execFileSync(process.execPath,args,{stdio:'pipe'}); }
  catch(error){exit=error.status;if(exit!==2)throw Error(String(error.stdout)+' '+String(error.stderr));}

  const result=JSON.parse(await readFile(file(option+'-result.json'),'utf8'));
  const check=result.analysis.checks.find(c=>c.id==='required-width');
  if(!result.execution.executed||result.execution.codeHash!==codeHash||!check|| (exit===2)!==Boolean(result.analysis.counts.fail))
    throw new Error('隔离执行记录、源码摘要或设计条件不匹配。');
  for(const format of ['svg','obj']) await save(option+'.'+format,await executeAgentTool('scene.export.'+format,result.scene));
  records.push({option,widthM,sceneHash:result.sceneHash,requiredWidth:check.status,codeHash,runtime:result.execution.runtime});
}
await save('project-task.json',{projectId:dossier.id,sourceRevision:dossier.sourceRevision,goal:dossier.brief,
  sources:{...intake.sources,plan:{documentId:planDoc.id,sha256:planDoc.sha256}},capabilityGap:plan.capabilityGap,developedModule:'trail-design.mjs',codeHash,executionMode:'reviewed local workerd; plans and module authored for this study',records,engineeringApproved:false});
