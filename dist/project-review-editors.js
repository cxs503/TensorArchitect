/** Editable project evidence records. Saving records does not certify professional compliance. */
import {
  PROJECT_DISCIPLINES,PROJECT_REFERENCE_ASPECTS,normalizeProjectDossier,analyzeProjectDossier,
  updateProjectStandard,updateProjectReference,updateProjectDecision,
} from './core/project-dossier.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const statuses={unconfirmed:'待确认',applicable:'已登记适用','not-applicable':'不适用',unassessed:'待评估',partial:'部分适用',proposed:'待决',accepted:'已采纳',rejected:'未采纳',unverified:'待核对建成依据','evidence-recorded':'已登记建成依据',incomplete:'资料仍不完整',recorded:'比较资料已登记'};
const badge=status=>'<span class="badge '+(['unconfirmed','unassessed','partial','proposed','unverified','incomplete'].includes(status)?'warning':'')+'">'+esc(statuses[status]??status)+'</span>';
const input=(name,value,{type='text',max=2000,required=false}={})=>'<input name="'+name+'" type="'+type+'"'+(type==='text'?' maxlength="'+max+'"':'')+(required?' required':'')+' value="'+esc(value)+'">';
const area=(name,value,{rows=2,max=4000,required=false}={})=>'<textarea name="'+name+'" rows="'+rows+'" maxlength="'+max+'"'+(required?' required':'')+'>'+esc(value)+'</textarea>';
const select=(name,value,options)=>'<select name="'+name+'">'+options.map(([id,label])=>'<option value="'+id+'"'+(id===value?' selected':'')+'>'+label+'</option>').join('')+'</select>';
const label=(caption,control,wide=false)=>'<label'+(wide?' class="span-2"':'')+'>'+caption+control+'</label>';
const note=text=>'<p class="muted span-2">'+esc(text)+'</p>';
const empty=text=>'<p class="empty-note">'+esc(text)+'</p>';
const fieldset=(title,body)=>'<fieldset class="span-2"><legend>'+esc(title)+'</legend>'+body+'</fieldset>';
function disciplines(row){
  return fieldset('适用专业',PROJECT_DISCIPLINES.map(discipline=>'<label class="check-label"><input type="checkbox" name="disciplineIds" value="'+discipline.id+'"'+(row.disciplineIds.includes(discipline.id)?' checked':'')+'>'+esc(discipline.label)+'</label>').join(''));
}
function documents(row,dossier){
  if(!dossier.documents.length)return note('尚无来源附件。可先记录来源文字，收到文件后再关联原件。');
  return '<details class="span-2"><summary>关联来源附件（可选）</summary>'+dossier.documents.map(document=>'<label class="check-label"><input type="checkbox" name="documentIds" value="'+esc(document.id)+'"'+(row.documentIds.includes(document.id)?' checked':'')+'>'+esc(document.originalName)+'</label>').join('')+'</details>';
}
function formStart(kind,row,dossier){return '<form data-project-editor="'+kind+'" data-record-id="'+esc(row.id)+'" data-project-id="'+esc(dossier.id)+'" data-source-revision="'+dossier.sourceRevision+'" class="form-grid">';}
const end=message=>note('保存会保留记录编号。工程输入发生变化后，旧版复核记录会标为过期。')+'<button class="button" type="submit">'+message+'</button></form></details>';

function standardHistory(row,dossier){
  if(!row.history?.length)return '';
  const files=new Map(dossier.documents.map(doc=>[doc.id,doc.originalName+' · '+doc.sha256]));
  const reviews=new Map(dossier.reviews.map(review=>[review.id,review]));
  const names=ids=>ids.map(id=>PROJECT_DISCIPLINES.find(d=>d.id===id)?.label??id).join('、');
  return '<section><h4>依据修订与影响</h4>'+row.history.map(entry=>{
    const old=entry.basis;
    const people=entry.reviewIds.map(id=>{
      const review=reviews.get(id);
      return review.reviewer+' · '+review.taskId+' · '+review.outcome+' · '+id;
    });
    return '<details><summary>'+esc('r'+entry.throughRevision+' → r'+(entry.throughRevision+1)+' · '+(old.edition||'未注明版本'))+'</summary>'
      +note([old.title,old.code,old.region,old.effectiveDate,statuses[old.applicability],old.confirmedBy,old.rationale].filter(Boolean).join(' · '))
      +note('原来源：'+old.source)+note('原来源文件：'+(old.documentIds.map(id=>files.get(id)).join('；')||'未关联'))
      +note('原适用专业：'+names(old.disciplineIds))+note('变更涉及专业：'+names(entry.disciplineIds))
      +note('直接任务：'+entry.taskIds.join('、'))+note('下游待核对任务：'+(entry.dependentTaskIds.join('、')||'无'))
      +note('变更前同版关联复核：'+(people.join('；')||'无'))+'</details>';
  }).join('')+'</section>';
}

function standardEditor(row,dossier){
  return '<details class="detail-card"><summary>'+esc(row.title)+badge(row.applicability)+'</summary>'+standardHistory(row,dossier)+formStart('standard',row,dossier)
    +label('依据名称',input('title',row.title,{max:500,required:true}),true)
    +label('编号',input('code',row.code,{max:160}))+label('版本',input('edition',row.edition,{max:160}))
    +label('适用地区',input('region',row.region,{max:300}))+label('施行日期',input('effectiveDate',row.effectiveDate,{type:'date'}))
    +label('来源（官方文件、资料名称或出处）',area('source',row.source,{max:4000}),true)
    +disciplines(row)+documents(row,dossier)
    +label('适用性',select('applicability',row.applicability,[['unconfirmed','待确认'],['applicable','本项目适用'],['not-applicable','本项目不适用']]))
    +label('适用性确认人',input('confirmedBy',row.confirmedBy,{max:200}))
    +label('适用或不适用的理由',area('rationale',row.rationale,{rows:3,max:4000}),true)
    +note('确认适用性需要版本、地区、施行日期、来源、理由和确认人。已确认依据换版后须重新确认；历次依据和当时的复核可在修订记录中查看。')+end('保存依据与适用性');
}
function decisionEditor(row,dossier){
  const type=row.value===null?'empty':typeof row.value==='number'?'number':typeof row.value==='boolean'?'boolean':'text';
  return '<details class="detail-card"><summary>'+esc(row.title)+badge(row.status)+'</summary>'+formStart('decision',row,dossier)
    +label('事项',input('title',row.title,{max:1000,required:true}),true)
    +label('值的类型',select('valueType',type,[['text','文字'],['number','数值'],['boolean','是或否（true / false）'],['empty','尚未提供']]))
    +label('决策状态',select('status',row.status,[['proposed','待决'],['accepted','已采纳'],['rejected','未采纳']]))
    +label('处理方式或值',area('value',row.value===null?'':String(row.value),{rows:3,max:8000}),true)
    +note('数值允许明确填写 0；布尔值填写 true 或 false。尚未提供保留为未知，不能用猜测值补齐。')
    +label('来源',area('source',row.source,{max:4000}),true)+disciplines(row)+documents(row,dossier)
    +label('决策人',input('decidedBy',row.decidedBy,{max:200}),true)
    +label('决策理由',area('rationale',row.rationale,{rows:3,max:6000}),true)
    +note('采纳或不采纳都需要来源、理由与责任人。采纳假设不会自动确认对应工程条件。')+end('保存设计决策');
}
function comparisonEditor(row){
  return PROJECT_REFERENCE_ASPECTS.map(aspect=>{const comparison=row.comparisons.find(item=>item.aspect===aspect.id)??{match:'unknown',evidence:'',source:''};return fieldset(aspect.label,
    label('比较结论',select('comparison-'+aspect.id+'-match',comparison.match,[['unknown','资料不足，待比较'],['similar','相近'],['different','存在差异']]))
    +label('比较证据与差异',area('comparison-'+aspect.id+'-evidence',comparison.evidence,{rows:2,max:4000}),true)
    +label('本维度证据来源',area('comparison-'+aspect.id+'-source',comparison.source,{rows:2,max:4000}),true));}).join('');
}
function referenceEditor(row,dossier,assessment){
  const gaps=assessment?.recordedGaps??row.gaps;
  return '<details class="detail-card"><summary>'+esc(row.title)+badge(row.applicability)+badge(assessment?.assessmentStatus??'incomplete')+'</summary>'
    +(gaps.length?'<ul class="blocked-list">'+gaps.map(gap=>'<li>'+esc(gap)+'</li>').join('')+'</ul>':'')+formStart('reference',row,dossier)
    +label('对标项目名称',input('title',row.title,{max:500,required:true}),true)
    +label('资料来源',area('source',row.source,{max:4000}),true)+disciplines(row)+documents(row,dossier)
    +label('建成依据',select('builtStatus',row.builtStatus,[['unverified','待核对'],['evidence-recorded','已登记建成依据']]))
    +label('资料可信程度',select('confidence',row.confidence,[['unassessed','待评估'],['low','低：证据有限'],['medium','中：部分直接资料'],['high','高：来源充分且已经核对']]))
    +label('建成事实的具体依据',area('completionEvidence',row.completionEvidence,{rows:3,max:4000}),true)
    +label('可信程度的判断理由',area('confidenceReason',row.confidenceReason,{rows:3,max:4000}),true)
    +label('本项目适用性',select('applicability',row.applicability,[['unassessed','待评估'],['applicable','已登记适用'],['partial','部分内容可参考'],['not-applicable','不适用']]),true)
    +label('可复用范围与限制',area('rationale',row.rationale,{rows:3,max:6000}),true)
    +comparisonEditor(row)
    +label('尚未解决的资料缺口（每行一项）',area('gaps',row.gaps.join('\n'),{rows:4,max:160000}),true)
    +note('不同项目可以互补覆盖比较维度。存在差异应如实记录；资料可信程度不会替代本项目计算或批准。')+end('保存对标比较');
}

/** Render escaped controls only. Sources are plain text, never executable links. */
export function renderProjectReviewEditors(input,report){
  const dossier=normalizeProjectDossier(input),analysis=report?.dossierId===dossier.id&&report.sourceRevision===dossier.sourceRevision?report:analyzeProjectDossier(dossier);
  const coverage=analysis.referenceCoverage,aspectName=id=>PROJECT_REFERENCE_ASPECTS.find(row=>row.id===id)?.label??id;
  const coverageHTML=coverage?note(coverage.status==='recorded'?'一个或多个案例的比较维度已登记；仍须在本项目重新计算与复核。':'案例比较仍缺：'+coverage.missingAspects.map(aspectName).join('、')+'。') : '';
  return {
    standardsHTML:dossier.standards.length?dossier.standards.map(row=>standardEditor(row,dossier)).join(''):empty('尚未登记设计依据。收到项目后按适用地区、版本和专业逐项核对。'),
    referencesHTML:coverageHTML+(dossier.references.length?dossier.references.map(row=>referenceEditor(row,dossier,analysis.references.find(item=>item.id===row.id))).join(''):empty('尚未登记对标项目。可以先收集有来源的项目资料，再比较适用条件。')),
    decisionsHTML:dossier.decisions.length?dossier.decisions.map(row=>decisionEditor(row,dossier)).join(''):empty('尚无待决事项。设计中遇到未明确的条件时，可在这里记录并追踪。'),
  };
}

function value(form,name){const control=form.elements?.namedItem?.(name)??form.elements?.[name];if(!control||typeof control.value!=='string')throw new TypeError('表单字段缺失：'+name);return control.value;}
function checked(form,name){return [...form.querySelectorAll('[name="'+name+'"]:checked')].map(control=>control.value);}
function decisionValue(form){
  const type=value(form,'valueType'),raw=value(form,'value'),trimmed=raw.trim();
  if(type==='empty')return null;if(type==='text')return raw;
  if(type==='boolean'){if(trimmed==='true')return true;if(trimmed==='false')return false;throw new TypeError('布尔值请填写 true 或 false；未知时选择“尚未提供”。');}
  if(type==='number'){if(!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)||!Number.isFinite(Number(trimmed)))throw new TypeError('请填写有效的有限数值；未知时选择“尚未提供”。');return Number(trimmed);}
  throw new TypeError('决策值类型不受支持');
}
/** Read a submitted editor. Core normalization remains the authority for confirmation requirements. */
export function readProjectReviewEditorForm(form,kind){
  const common={source:value(form,'source'),disciplineIds:checked(form,'disciplineIds'),documentIds:checked(form,'documentIds')};
  if(kind==='standard')return {...common,title:value(form,'title'),code:value(form,'code'),edition:value(form,'edition'),region:value(form,'region'),effectiveDate:value(form,'effectiveDate'),applicability:value(form,'applicability'),confirmedBy:value(form,'confirmedBy'),rationale:value(form,'rationale')};
  if(kind==='decision')return {...common,title:value(form,'title'),value:decisionValue(form),status:value(form,'status'),decidedBy:value(form,'decidedBy'),rationale:value(form,'rationale')};
  if(kind==='reference'){
    const comparisons=PROJECT_REFERENCE_ASPECTS.map(aspect=>({aspect:aspect.id,match:value(form,'comparison-'+aspect.id+'-match'),evidence:value(form,'comparison-'+aspect.id+'-evidence'),source:value(form,'comparison-'+aspect.id+'-source')})).filter(row=>row.match!=='unknown'||row.evidence.trim()||row.source.trim());
    return {...common,title:value(form,'title'),builtStatus:value(form,'builtStatus'),completionEvidence:value(form,'completionEvidence'),confidence:value(form,'confidence'),confidenceReason:value(form,'confidenceReason'),applicability:value(form,'applicability'),rationale:value(form,'rationale'),comparisons,gaps:value(form,'gaps').split(/\r?\n/).map(row=>row.trim()).filter(Boolean)};
  }
  throw new TypeError('项目编辑器类型不受支持');
}

const installs=new WeakMap();
const definitions=[
  {kind:'standard',id:'standard-list',update:updateProjectStandard,message:'设计依据已保存；适用性按本次实际填写保留。'},
  {kind:'reference',id:'reference-list',update:updateProjectReference,message:'对标比较已保存，已知差异与资料缺口继续保留。'},
  {kind:'decision',id:'decision-list',update:updateProjectDecision,message:'设计决策已保存；旧来源版本复核记录按变化失效。'},
];
/** Delegate submit events so root rendering can replace editor HTML without replacing listeners. */
export function installProjectReviewEditors({documentRoot=globalThis.document,getState,save,action=operation=>operation()}={}){
  if(!documentRoot||typeof getState!=='function'||typeof save!=='function'||typeof action!=='function')throw new TypeError('项目编辑器需要文档、当前状态读取和原子保存接口');
  const resolved=definitions.map(definition=>{const container=documentRoot.getElementById?.(definition.id)??documentRoot.querySelector?.('#'+definition.id);if(!container?.addEventListener||!container?.removeEventListener||!container?.contains)throw new TypeError('项目编辑器容器不存在：'+definition.id);return {definition,container};});
  installs.get(documentRoot)?.();
  const listeners=[];
  for(const {definition,container} of resolved){
    const handler=event=>{
      const form=event.target?.closest?.('form[data-project-editor]');
      if(!form||form.dataset.projectEditor!==definition.kind||!container.contains(form))return;
      event.preventDefault();
      return action(async()=>{
        const state=getState();if(!state?.dossier)throw new Error('当前没有打开的项目，请重新打开后再保存。');
        if(form.dataset.projectId!==state.dossier.id||!/^\d+$/.test(form.dataset.sourceRevision??'')||Number(form.dataset.sourceRevision)!==state.dossier.sourceRevision)throw new Error('项目来源版本已变化，请保留当前输入并重新打开本项核对后保存。');
        const changes=readProjectReviewEditorForm(form,definition.kind),dossier=definition.update(state.dossier,form.dataset.recordId,changes);
        await save({...state,dossier},definition.message);
      });
    };
    container.addEventListener('submit',handler);listeners.push([container,handler]);
  }
  const cleanup=()=>{for(const [container,handler] of listeners)container.removeEventListener('submit',handler);if(installs.get(documentRoot)===cleanup)installs.delete(documentRoot);};
  installs.set(documentRoot,cleanup);return cleanup;
}
