/** Project inputs and evidence-backed planning. This module does not perform professional design. */
import {normalizeProjectPDFRegion} from './project-documents.js';
export const PROJECT_DOSSIER_FORMAT='tensorarchitect-project-dossier';
export const PROJECT_DOSSIER_VERSION=1;
export const PROJECT_DOSSIER_MAX_BYTES=2*1024*1024;

const freezeRows=rows=>Object.freeze(rows.map(row=>Object.freeze({...row,...(row.disciplineIds?{disciplineIds:Object.freeze([...row.disciplineIds])}:{})})));
export const PROJECT_DISCIPLINES=freezeRows([
  {id:'site',label:'总图'}, {id:'architecture',label:'建筑'}, {id:'structure',label:'结构'},
  {id:'hvac',label:'暖通空调'}, {id:'plumbing',label:'给排水'}, {id:'fire',label:'消防'},
  {id:'electrical',label:'电气'}, {id:'intelligent',label:'智能化与弱电'},
  {id:'interiors',label:'精装修'}, {id:'energy',label:'节能与低碳'},
  {id:'cost',label:'工程造价'}, {id:'cad',label:'CAD 交付'}
]);
const disciplineIds=PROJECT_DISCIPLINES.map(row=>row.id),all=()=>[...disciplineIds];
export const PROJECT_DOCUMENT_ROLES=freezeRows([
  {id:'concept-model',label:'方案三维模型',disciplineIds:['architecture','structure','hvac','plumbing','fire','electrical','intelligent']},
  {id:'design-brief',label:'设计任务书',disciplineIds:all()},
  {id:'site-survey',label:'地形测绘与红线',disciplineIds:['site','architecture','structure','plumbing']},
  {id:'planning-approval',label:'规划条件与方案批复',disciplineIds:['site','architecture','fire']},
  {id:'geotechnical-report',label:'岩土勘察资料',disciplineIds:['structure']},
  {id:'utility-conditions',label:'市政与能源接驳条件',disciplineIds:['site','hvac','plumbing','fire','electrical']},
  {id:'reference-drawings',label:'对标项目图纸',disciplineIds:all()},
  {id:'reference-calculations',label:'对标项目计算书',disciplineIds:['structure','hvac','plumbing','fire','electrical']},
  {id:'reference-cost',label:'对标项目造价',disciplineIds:['cost']},
  {id:'cad-standard',label:'图框、图层与 CAD 交付标准',disciplineIds:['cad']},
  {id:'review-evidence',label:'复核与接收记录',disciplineIds:all()},
  {id:'other',label:'其他明确来源资料',disciplineIds:all()}
]);
const condition=(id,label,ids,unit='',type='scalar')=>({id,label,disciplineIds:ids,unit,type});
export const PROJECT_CONDITION_DEFINITIONS=freezeRows([
  condition('project-location','项目地址与适用行政区域',all()),
  condition('project-use','使用功能、人员与运营条件',all()),
  condition('project-scale','建筑面积、层数与地上地下范围',all()),
  condition('design-stage','委托设计阶段与交付范围',all()),
  condition('source-dimensions','模型单位、关键尺寸与层高',['architecture','structure','hvac','plumbing','fire','electrical','intelligent']),
  condition('survey-coordinates','测绘坐标、高程、真北与基准',['site','architecture','structure','plumbing']),
  condition('site-boundary','用地红线、周边建筑与场地现状',['site','architecture','fire']),
  condition('planning-limits','退界、限高、容积率与规划指标',['site','architecture']),
  condition('site-access','道路衔接、出入口及消防登高场地条件',['site','fire']),
  condition('finished-levels','室内外标高与场地排水条件',['site','architecture','plumbing']),
  condition('architectural-assemblies','围护、屋面、门窗和装修性能要求',['architecture','hvac','fire','cost']),
  condition('accessibility-basis','无障碍使用条件与适用要求',['site','architecture']),
  condition('design-working-life','结构设计工作年限与安全目标',['structure']),
  condition('geotechnical-basis','地勘、地下水与基础设计条件',['structure']),
  condition('structural-system','结构体系候选与限制',['structure','architecture']),
  condition('structural-materials','结构材料等级、耐久性与环境条件',['structure','cost']),
  condition('design-actions','恒活荷载、风雪及其他设计作用',['structure']),
  condition('seismic-basis','抗震设防、场地类别与地震作用依据',['structure']),
  condition('indoor-design','室内温湿度、新风与舒适指标',['hvac']),
  condition('outdoor-climate','当地室外设计参数及气象来源',['hvac']),
  condition('operating-profile','人数、设备、照明与使用时段',['hvac','electrical']),
  condition('hvac-energy','冷热源、能源与设备布置限制',['hvac','cost']),
  condition('plumbing-utilities','水源水压、水质、雨污水接驳及标高',['plumbing','fire','site']),
  condition('water-demands','生活生产用水、排水与雨水设计需求',['plumbing']),
  condition('fire-design-basis','防火分类、分区、人数与系统设计依据',['fire','architecture','hvac','plumbing','electrical']),
  condition('electrical-supply','供电电压、容量、接入位置及计量条件',['electrical']),
  condition('load-reliability','负荷等级、备用电源与持续供电要求',['electrical','fire']),
  condition('electrical-equipment','设备负荷表、照明及插座使用需求',['electrical']),
  condition('intelligent-brief','通信、网络、安防、楼控及接口需求',['intelligent']),
  condition('interior-room-data','房间装修范围、材料性能、完成面与儿童使用要求',['interiors','architecture','fire']),
  condition('interior-ceiling-interfaces','吊顶净高、机电末端、检修与固定家具条件',['interiors','hvac','electrical','intelligent']),
  condition('energy-service-boundary','节能基准与设计的气象、面积、用途和运行服务边界',['energy','hvac','electrical']),
  condition('energy-system-performance','分时负荷、设备效率、输配及光伏运行数据',['energy','hvac','electrical']),
  condition('carbon-factor-basis','运营及材料碳核算边界、排放因子与版本来源',['energy','cost']),
  condition('budget-cap','项目总投资或建安费控制值',['cost'],'元','number'),
  condition('budget-scope','预算费用范围、专业范围及排除项',['cost']),
  condition('budget-include-tax','控制价是否包含税费',['cost'],'','boolean'),
  condition('price-basis','计价地区、时点、币种与价格来源',['cost']),
  condition('cad-version','DWG 版本与指定接收 CAD 软件',['cad']),
  condition('drawing-standard','图层、字体、线型、图框、尺寸与外部参照标准',['cad']),
  condition('review-responsibility','设计复核、专业审签与成果接收责任安排',all())
]);
const definitions=new Map(PROJECT_CONDITION_DEFINITIONS.map(row=>[row.id,row]));
export const PROJECT_REFERENCE_ASPECTS=freezeRows([
  {id:'location',label:'区位与周边条件'},{id:'climate',label:'气候环境'},{id:'use',label:'用途与使用人数'},
  {id:'scale',label:'规模与层数'},{id:'structure',label:'结构与地基'},{id:'systems',label:'机电与消防系统'},
  {id:'budget',label:'造价及价格时点'},{id:'standards',label:'规范版本与适用地区'}
]);
const forbidden=new Set(['__proto__','prototype','constructor']);
const own=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
const encode=new TextEncoder();
let idCounter=0;
function newId(prefix){
  const crypto=globalThis.crypto;
  if(typeof crypto?.randomUUID==='function')return prefix+'-'+crypto.randomUUID();
  if(typeof crypto?.getRandomValues==='function')return prefix+'-'+[...crypto.getRandomValues(new Uint8Array(16))].map(n=>n.toString(16).padStart(2,'0')).join('');
  // Local record identifiers are not credentials. A secure random API is not required to edit a dossier.
  return prefix+'-'+Date.now().toString(36)+'-'+(++idCounter).toString(36)+'-'+Math.random().toString(36).slice(2,12);
}
function preflight(value){
  const seen=new Set();
  function visit(item,depth){
    if(depth>16)throw new RangeError('项目资料嵌套过深');
    if(item===null||typeof item==='boolean'||typeof item==='string')return;
    if(typeof item==='number'){if(!Number.isFinite(item))throw new TypeError('项目资料不能包含非有限数');return;}
    if(typeof item!=='object')throw new TypeError('项目资料只接受 JSON 数据');
    if(seen.has(item))throw new TypeError('项目资料不能包含循环引用');seen.add(item);
    if(Array.isArray(item)){
      if(item.length>2000)throw new RangeError('项目资料数组过长');
      for(const key of Reflect.ownKeys(item))if(key!=='length'&&(typeof key!=='string'||!/^(0|[1-9]\d*)$/.test(key)||Number(key)>=item.length))throw new TypeError('项目资料数组不能包含额外或危险字段');
      for(let i=0;i<item.length;i++){const descriptor=Object.getOwnPropertyDescriptor(item,i);if(!descriptor)throw new TypeError('项目资料不能包含稀疏数组');if(!own(descriptor,'value'))throw new TypeError('项目资料不能包含访问器');visit(descriptor.value,depth+1);}
    }
    else {if(![Object.prototype,null].includes(Object.getPrototypeOf(item)))throw new TypeError('项目资料必须使用普通对象');for(const key of Reflect.ownKeys(item)){if(typeof key!=='string'||forbidden.has(key))throw new TypeError('项目资料包含危险字段');const descriptor=Object.getOwnPropertyDescriptor(item,key);if(!own(descriptor,'value'))throw new TypeError('项目资料不能包含访问器');visit(descriptor.value,depth+1);}}
    seen.delete(item);
  }
  visit(value,0);
  if(encode.encode(JSON.stringify(value)).length>PROJECT_DOSSIER_MAX_BYTES)throw new RangeError('项目资料超过 2 MiB 上限；附件内容应单独保存');
}
function object(value,keys,label){if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new TypeError(label+' 必须为普通对象');for(const key of Object.keys(value))if(forbidden.has(key)||!keys.includes(key))throw new TypeError(label+' 含未知或危险字段 '+key);return value;}
function text(value,label,max=2000,required=false){if(typeof value!=='string'||value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))throw new TypeError(label+' 文本无效');const result=value.trim();if(required&&!result)throw new TypeError(label+' 不能为空');return result;}
function id(value,label='ID'){const result=text(value,label,160,true);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(result)||forbidden.has(result))throw new TypeError(label+' 无效');return result;}
function choice(value,choices,label){if(!choices.includes(value))throw new RangeError(label+' 不受支持');return value;}
function integer(value,label,min=0,max=Number.MAX_SAFE_INTEGER){if(!Number.isSafeInteger(value)||value<min||value>max)throw new RangeError(label+' 须为范围内的整数');return value;}
function bool(value,label){if(typeof value!=='boolean')throw new TypeError(label+' 须为布尔值');return value;}
function timestamp(value,label){if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)||!Number.isFinite(Date.parse(value)))throw new TypeError(label+' 须为有效 UTC ISO 时间');const parsed=new Date(value).toISOString();if(parsed.slice(0,19)!==value.slice(0,19))throw new TypeError(label+' 日期无效');return parsed;}
function date(value,label){if(value===''||value===null)return '';if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw new TypeError(label+' 须为有效 YYYY-MM-DD');return value;}
function array(value,label,max){if(!Array.isArray(value)||value.length>max)throw new RangeError(label+' 数组无效或超限');return value;}
function unique(rows,label){if(new Set(rows.map(row=>row.id)).size!==rows.length)throw new TypeError(label+' ID 重复');return rows;}
function strings(value,label,max=100,length=2000){const rows=array(value,label,max).map(item=>text(item,label,length,true));if(new Set(rows).size!==rows.length)throw new TypeError(label+' 含重复项');return rows;}
function disciplines(value,label='专业范围'){const rows=array(value,label,disciplineIds.length).map(item=>choice(item,disciplineIds,label));if(!rows.length||new Set(rows).size!==rows.length)throw new TypeError(label+' 不能为空或重复');return rows;}
function scalar(value,label){if(value===null)return null;if(typeof value==='string')return text(value,label,8000);if(typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value))return value;throw new TypeError(label+' 只接受文本、有限数、布尔值或 null');}
const hasValue=value=>value!==null&&value!==undefined&&(typeof value!=='string'||value.trim()!=='');
function documentIds(value,known,label){return strings(value??[],label,200,160).map(value=>{id(value);if(!known.has(value))throw new TypeError(label+' 引用不存在的文件 '+value);return value;});}
function sourceFields(row,known){return {source:text(row.source??'','来源',4000),documentIds:documentIds(row.documentIds,known,'来源文件')};}
function normalizeDocument(row){
  object(row,['id','role','originalName','mime','bytes','sha256','source','receivedAt','notes'],'文件元数据');
  const originalName=text(row.originalName,'原始文件名',255,true);if(/[\\/\r\n]/.test(originalName)||['.','..'].includes(originalName))throw new TypeError('原始文件名须为不含路径的文件名');
  const mime=text(row.mime??'application/octet-stream','MIME',120,true);if(!/^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/.test(mime))throw new TypeError('MIME 无效');
  const sha256=text(row.sha256,'SHA-256',64,true).toLowerCase();if(!/^[a-f0-9]{64}$/.test(sha256))throw new TypeError('SHA-256 须为 64 位十六进制摘要');
  return {id:id(row.id),role:choice(row.role,PROJECT_DOCUMENT_ROLES.map(item=>item.id),'资料角色'),originalName,mime,bytes:integer(row.bytes,'文件字节数',0,512*1024*1024),sha256,source:text(row.source??'','文件来源',4000),receivedAt:timestamp(row.receivedAt,'接收时间'),notes:text(row.notes??'','文件备注',4000)};
}
function normalizeCondition(row,known){
  object(row,['id','value','unit','source','documentIds','status','confirmedBy'],'项目条件');
  const key=id(row.id),definition=definitions.get(key);if(!definition)throw new RangeError('未知项目条件 '+key);
  const value=scalar(row.value??null,'条件值'),status=choice(row.status??'unconfirmed',['unconfirmed','confirmed'],'条件状态'),fields=sourceFields(row,known),confirmedBy=text(row.confirmedBy??'','确认人',200);
  if(hasValue(value)&&definition.type==='number'&&(typeof value!=='number'||value<0))throw new TypeError(definition.label+' 须为非负有限数');
  if(hasValue(value)&&definition.type==='boolean'&&typeof value!=='boolean')throw new TypeError(definition.label+' 须为布尔值');
  if(status==='confirmed'&&(!hasValue(value)||!fields.source||!confirmedBy))throw new TypeError('确认条件必须有值、来源及确认人');
  return {id:key,value,unit:text(row.unit??definition.unit,'单位',80),...fields,status,confirmedBy};
}
function normalizeRequirement(row,known){
  object(row,['id','text','disciplineIds','source','documentIds','acceptance','status','confirmedBy'],'项目需求');
  const fields=sourceFields(row,known),status=choice(row.status??'captured',['captured','confirmed'],'需求状态'),acceptance=text(row.acceptance??'','验收标准',6000),confirmedBy=text(row.confirmedBy??'','需求确认人',200);
  if(!fields.source)throw new TypeError('需求必须有来源');if(status==='confirmed'&&(!acceptance||!confirmedBy))throw new TypeError('已确认需求必须有验收标准及确认人');
  const scope=row.disciplineIds??[];
  const requirementDisciplines=status==='captured'&&Array.isArray(scope)&&scope.length===0?[]:disciplines(scope,'需求适用专业');
  return {id:id(row.id),text:text(row.text,'需求内容',8000,true),disciplineIds:requirementDisciplines,...fields,acceptance,status,confirmedBy};
}
function standardFields(row,known){
  object(row,['id','title','code','edition','region','effectiveDate','source','documentIds','disciplineIds','applicability','confirmedBy','rationale'],'设计依据');
  const fields=sourceFields(row,known),title=text(row.title,'依据名称',500,true),code=text(row.code??'','依据编号',160),edition=text(row.edition??'','依据版本',160),region=text(row.region??'','依据适用地区',300),effectiveDate=date(row.effectiveDate??'','依据施行日期'),applicability=choice(row.applicability??'unconfirmed',['unconfirmed','applicable','not-applicable'],'依据适用性'),confirmedBy=text(row.confirmedBy??'','依据确认人',200),rationale=text(row.rationale??'','适用性理由',4000);
  if(applicability!=='unconfirmed'&&(!fields.source||!edition||!region||!effectiveDate||!confirmedBy||!rationale))throw new TypeError('确认依据适用性必须记录版本、地区、日期、来源、理由及确认人');
  return {id:id(row.id),title,code,edition,region,effectiveDate,...fields,disciplineIds:disciplines(row.disciplineIds??all()),applicability,confirmedBy,rationale};
}
// Preserve the original fields and the impact as recorded at the time of the edit.
function normalizeStandard(row,known,sourceRevision,reviews){
  const {history,...current}=row;
  const standard=standardFields(current,known);
  if(history===undefined)return standard;
  let previousRevision=0;
  const entries=array(history,'依据历史',1000).map(entry=>{
    object(entry,['throughRevision','basis','disciplineIds','taskIds','dependentTaskIds','reviewIds'],'依据变更');
    const throughRevision=integer(entry.throughRevision,'依据旧版截至来源修订',previousRevision+1,sourceRevision-1);
    previousRevision=throughRevision;
    const basis=standardFields(entry.basis,known);
    if(basis.id!==standard.id)throw new TypeError('依据历史记录编号不符');
    const tasks=key=>strings(entry[key],'受影响任务',TASKS.length,160).map(value=>choice(value,[...taskIds],'受影响任务'));
    const direct=tasks('taskIds'),dependent=tasks('dependentTaskIds');
    if(dependent.some(value=>direct.includes(value)))throw new TypeError('受影响任务重复');
    const reviewIds=strings(entry.reviewIds,'依据变更关联复核',1000,160);
    for(const value of reviewIds)if(reviews.get(value)?.sourceRevision!==throughRevision)throw new TypeError('依据变更引用不存在或不同版本的复核');
    return {throughRevision,basis,disciplineIds:disciplines(entry.disciplineIds),taskIds:direct,dependentTaskIds:dependent,reviewIds};
  });
  return entries.length?{...standard,history:entries}:standard;
}
function normalizeDecision(row,known){
  object(row,['id','title','value','disciplineIds','source','documentIds','status','decidedBy','rationale'],'假设与设计决策');
  const fields=sourceFields(row,known),status=choice(row.status??'proposed',['proposed','accepted','rejected'],'决策状态'),decidedBy=text(row.decidedBy??'','决策人',200),rationale=text(row.rationale??'','决策理由',6000),value=scalar(row.value??null,'决策值');
  if(status!=='proposed'&&(!fields.source||!decidedBy||!rationale))throw new TypeError('已决事项须记录来源、理由与责任人');
  return {id:id(row.id),title:text(row.title,'决策事项',1000,true),value,disciplineIds:disciplines(row.disciplineIds??all()),...fields,status,decidedBy,rationale};
}
function normalizeReference(row,known){
  object(row,['id','title','source','documentIds','builtStatus','completionEvidence','disciplineIds','applicability','rationale','confidence','confidenceReason','comparisons','gaps'],'对标项目');
  const fields=sourceFields(row,known),builtStatus=choice(row.builtStatus??'unverified',['unverified','evidence-recorded'],'建成依据状态'),completionEvidence=text(row.completionEvidence??'','建成依据',4000),applicability=choice(row.applicability??'unassessed',['unassessed','applicable','partial','not-applicable'],'对标适用性'),rationale=text(row.rationale??'','对标理由',6000),confidence=choice(row.confidence??'unassessed',['unassessed','low','medium','high'],'对标可信程度'),confidenceReason=text(row.confidenceReason??'','可信程度依据',4000);
  if(builtStatus==='evidence-recorded'&&(!fields.source||!completionEvidence))throw new TypeError('建成依据必须有来源与具体说明');
  if(applicability!=='unassessed'&&(!fields.source||!rationale))throw new TypeError('对标适用性必须有来源与理由');
  if(confidence!=='unassessed'&&!confidenceReason)throw new TypeError('对标可信程度必须有依据');
  const comparisons=array(row.comparisons??[],'对标维度',12).map(item=>{object(item,['aspect','match','evidence','source'],'对标维度');const aspect=choice(item.aspect,['location','climate','use','scale','structure','systems','budget','standards'],'对标维度'),match=choice(item.match??'unknown',['unknown','similar','different'],'对标匹配'),evidence=text(item.evidence??'','对标证据',4000),source=text(item.source??'','对标证据来源',4000);if(match!=='unknown'&&(!evidence||!source))throw new TypeError('对标结论必须有证据与来源');return {aspect,match,evidence,source};});
  if(new Set(comparisons.map(item=>item.aspect)).size!==comparisons.length)throw new TypeError('对标维度重复');
  return {id:id(row.id),title:text(row.title,'对标项目名称',500,true),...fields,builtStatus,completionEvidence,disciplineIds:disciplines(row.disciplineIds??all()),applicability,rationale,confidence,confidenceReason,comparisons,gaps:strings(row.gaps??[],'对标资料缺口',40,4000)};
}

const task=(id,discipline,title,{dependencies=[],conditions=[],roles=[],deliverables=[],capability='external-tool',scope='',standards=true}={})=>({id,discipline,title,dependencies,conditions,roles,deliverables,capability,scope,standards});
const TASKS=[
  task('intake.inventory','coordination','核对原始文件、版本与可读取范围',{roles:['concept-model','design-brief'],deliverables:['原始文件清单与摘要','格式、单位、内容缺项报告'],capability:'builtin',scope:'仅校验资料元数据，附件语义和工程内容须另行读取',standards:false}),
  task('intake.requirements','coordination','核对任务书需求和可验收指标',{dependencies:['intake.inventory'],conditions:['project-location','project-use','project-scale','design-stage','review-responsibility'],deliverables:['逐条需求—来源—专业—验收矩阵'],capability:'professional-review',standards:false}),
  task('intake.reference','coordination','核对建成案例的可比条件与缺口',{dependencies:['intake.requirements'],deliverables:['对标适用性与证据矩阵'],capability:'professional-review',standards:false}),
  task('intake.standards','coordination','确定本项目设计依据及适用版本',{dependencies:['intake.requirements'],deliverables:['分专业设计依据与未实现校核清单'],capability:'professional-review',standards:false}),
  task('site.basis','site','核对用地、坐标、标高与规划条件',{dependencies:['intake.requirements'],conditions:['survey-coordinates','site-boundary','planning-limits','site-access','finished-levels'],roles:['site-survey','planning-approval'],deliverables:['场地条件表','坐标与标高基准表']}),
  task('site.design','site','设计竖向、道路、接驳与室外综合管线',{dependencies:['site.basis','fire.strategy'],conditions:['plumbing-utilities'],roles:['utility-conditions'],deliverables:['总平面图','竖向与道路图','室外综合管线协调图']}),
  task('architecture.semantic-model','architecture','将方案几何转为经核对的建筑语义模型',{dependencies:['intake.inventory','intake.requirements'],conditions:['source-dimensions'],roles:['concept-model'],deliverables:['楼层、轴网、墙板、门窗及空间语义模型','模型差异与不支持对象报告'],scope:'SKP 解析及任意网格到 BIM 转换需要已验收适配器'}),
  task('architecture.layout','architecture','深化平面、竖向交通、功能与面积',{dependencies:['architecture.semantic-model','intake.standards'],conditions:['architectural-assemblies','accessibility-basis'],deliverables:['各层平面','面积与门窗表','无障碍与竖向交通设计']}),
  task('architecture.details','architecture','设计围护做法、构造节点及材料要求',{dependencies:['architecture.layout','fire.strategy'],conditions:['architectural-assemblies'],deliverables:['墙身、屋面、防水及楼梯节点','材料做法表','门窗构造与性能要求']}),
  task('architecture.drawings','architecture','编制建筑施工图并核对图模一致性',{dependencies:['architecture.details'],deliverables:['建筑设计说明','平立剖施工图','详图与门窗表'],scope:'既有 DXF 平立剖工具可复用；完整施工内容仍须设计'}),
  task('structure.scheme','structure','设计并比较结构体系与基础方案',{dependencies:['architecture.semantic-model','intake.standards'],conditions:['structural-system','geotechnical-basis','structural-materials','design-working-life'],roles:['geotechnical-report'],deliverables:['结构体系、柱网及基础方案比较']}),
  task('structure.actions','structure','建立设计作用、组合及计算模型',{dependencies:['structure.scheme'],conditions:['design-actions','seismic-basis'],deliverables:['荷载取值与组合表','分析模型与边界条件']}),
  task('structure.analysis','structure','执行整体分析、抗震、稳定与基础计算',{dependencies:['structure.actions'],deliverables:['整体结构计算书','抗震与稳定结果','基础计算书'],scope:'可复用二维及三维线弹性直杆分析；三维直杆不覆盖剪力墙、抗震、稳定、基础及完整规范设计'}),
  task('structure.members','structure','完成构件承载力、配筋和连接设计',{dependencies:['structure.analysis'],deliverables:['构件验算','配筋与连接设计','构件设计变更记录']}),
  task('structure.drawings','structure','编制结构施工图并关联计算结果',{dependencies:['structure.members'],deliverables:['结构设计说明','基础及各层结构平面','配筋图与节点详图']}),
  task('hvac.loads','hvac','计算冷热负荷、新风与通风需求',{dependencies:['architecture.layout','intake.standards'],conditions:['indoor-design','outdoor-climate','operating-profile','architectural-assemblies'],deliverables:['逐房间冷热负荷及新风计算书']}),
  task('hvac.systems','hvac','设计冷热源、空调、通风与控制系统',{dependencies:['hvac.loads','fire.strategy'],conditions:['hvac-energy'],roles:['utility-conditions'],deliverables:['系统方案与设备选型','水风系统计算','控制与调试要求']}),
  task('hvac.drawings','hvac','完成暖通平面、系统与节点图',{dependencies:['hvac.systems'],deliverables:['暖通说明','设备表','空调通风平面与系统图','安装与检修节点']}),
  task('plumbing.demand','plumbing','计算用水、排水及雨水需求',{dependencies:['architecture.layout','intake.standards'],conditions:['plumbing-utilities','water-demands'],roles:['utility-conditions'],deliverables:['生活生产用水及排水计算','雨水设计计算']}),
  task('plumbing.systems','plumbing','设计给排水系统、水池泵组及管径',{dependencies:['plumbing.demand','fire.strategy'],deliverables:['给排水系统与设备选型','水力计算','接驳与卫生防护要求'],scope:'稳态管网求解是部分计算工具，不自动设计完整系统'}),
  task('plumbing.drawings','plumbing','完成给排水平面、系统及节点图',{dependencies:['plumbing.systems'],deliverables:['给排水说明','设备表','各层管线平面及系统图','设备与接驳节点']}),
  task('fire.strategy','fire','确定防火、分区、疏散及消防系统策略',{dependencies:['architecture.semantic-model','intake.standards'],conditions:['fire-design-basis','site-access'],deliverables:['防火设计依据','分区与疏散设计','消防系统需求与跨专业条件']}),
  task('fire.systems','fire','完成消防水、电、报警与防排烟联动设计',{dependencies:['fire.strategy','hvac.systems','plumbing.systems','electrical.systems','intelligent.systems'],deliverables:['消防给水、防排烟、报警与应急供电计算','联动控制逻辑','专业接口核对记录']}),
  task('fire.drawings','fire','编制消防专项图纸与系统说明',{dependencies:['fire.systems'],deliverables:['防火分区与疏散图','消防系统平面与原理图','防排烟与报警联动图']}),
  task('electrical.loads','electrical','确定负荷等级并计算用电需求',{dependencies:['architecture.layout','intake.standards'],conditions:['electrical-supply','load-reliability','electrical-equipment','operating-profile'],roles:['utility-conditions'],deliverables:['用电设备与负荷表','供电及备用电源方案']}),
  task('electrical.systems','electrical','设计供配电、线路、保护与防雷接地',{dependencies:['electrical.loads','fire.strategy'],deliverables:['短路、电压降及保护配合计算','电缆与配电箱选型','防雷接地及应急照明设计']}),
  task('electrical.drawings','electrical','编制电气平面、系统与安装图',{dependencies:['electrical.systems'],deliverables:['电气说明及设备表','配电系统图','动力照明与应急平面','防雷接地及安装节点']}),
  task('intelligent.systems','intelligent','设计通信、网络、安防与楼控系统',{dependencies:['architecture.layout','intake.standards','fire.strategy'],conditions:['intelligent-brief'],deliverables:['系统容量与拓扑','设备与接口表','消防及建筑设备联动边界']}),
  task('intelligent.drawings','intelligent','编制弱电与智能化图纸',{dependencies:['intelligent.systems'],deliverables:['弱电智能化说明','设备与点表','布点、桥架及系统图']}),
  task('interiors.design','interiors','设计房间装修做法、吊顶与固定家具',{dependencies:['architecture.layout','fire.strategy'],conditions:['interior-room-data','interior-ceiling-interfaces'],deliverables:['房间材料与性能表','地坪及吊顶完成面','机电末端及检修协调条件']}),
  task('interiors.drawings','interiors','编制精装修平面、内立面及构造节点',{dependencies:['interiors.design','hvac.systems','electrical.systems','intelligent.systems'],deliverables:['装修说明与材料表','地坪及吊顶图','内立面、固定家具与节点图']}),
  task('energy.boundary','energy','统一节能与低碳比较边界',{dependencies:['architecture.layout','intake.standards'],conditions:['energy-service-boundary','carbon-factor-basis'],deliverables:['基准与设计的共同服务边界','气象时段及排放因子来源']}),
  task('energy.analysis','energy','计算分项能源与运营碳并校核节能目标',{dependencies:['energy.boundary','hvac.loads','hvac.systems','electrical.systems'],conditions:['energy-system-performance'],deliverables:['全年逐时负荷与系统能耗证据','分项能源及运营碳计算书','可再生能源与绿建目标核对'],scope:'内置分时能源账本使用显式负荷，不替代动态负荷模拟、围护热工或绿建评价'}),
  task('coordination.model','coordination','校核专业接口、净高、碰撞及预留预埋',{dependencies:['site.design','architecture.drawings','structure.drawings','hvac.drawings','plumbing.drawings','fire.drawings','electrical.drawings','intelligent.drawings','interiors.drawings','energy.analysis'],deliverables:['综合协调模型','碰撞与净高问题闭环','预留预埋会签'],capability:'professional-review',standards:false}),
  task('cost.basis','cost','确定计量计价依据与预算范围',{dependencies:['intake.requirements'],conditions:['budget-cap','budget-scope','budget-include-tax','price-basis'],deliverables:['造价范围与计价依据','分专业费用限额']}),
  task('cost.quantities','cost','按项目计量规则编制分专业工程量',{dependencies:['cost.basis','coordination.model'],deliverables:['分专业工程量清单','缺项、扣减与计量证据']}),
  task('cost.budget','cost','编制预算并核对总投资限制',{dependencies:['cost.quantities'],deliverables:['分专业预算','设备、措施、税费及其他费用','限额对比与方案调整建议']}),
  task('cad.profile','cad','确认接收软件、模板及 CAD 交付约定',{dependencies:['intake.requirements'],conditions:['cad-version','drawing-standard'],roles:['cad-standard'],deliverables:['CAD 交付配置','图框、图层、字体与外参清单'],capability:'professional-review',standards:false}),
  task('cad.dwg','cad','生成原生 DWG 并检查可编辑实体',{dependencies:['cad.profile','coordination.model'],deliverables:['按专业分册的 DWG 文件','转换日志与实体检查'],scope:'需要合法且经过验收的 DWG 引擎；DXF 导出不能冒充 DWG',standards:false}),
  task('cad.roundtrip','cad','在指定 CAD 中打开、编辑、回存及打印验收',{dependencies:['cad.dwg'],deliverables:['真实接收软件版本与打开日志','图层、字体、尺寸、外参及打印检查','回存文件与差异记录'],capability:'professional-review',standards:false}),
  task('review.independent','coordination','独立复核计算、图纸、预算及规范覆盖',{dependencies:['coordination.model','cost.budget','cad.roundtrip'],deliverables:['逐专业复核意见','设计修改与关闭记录','未完成范围清单'],capability:'professional-review',standards:false}),
  task('review.acceptance','coordination','组织专业审签和最终成果接收',{dependencies:['review.independent'],conditions:['review-responsibility'],deliverables:['责任主体审签记录','最终成果目录与版本','接收记录'],capability:'professional-review',standards:false})
];
const taskIds=new Set(TASKS.map(row=>row.id));
function normalizeReview(row,known,sourceRevision){
  object(row,['id','taskId','kind','outcome','sourceRevision','reviewer','reviewedAt','evidence','documentIds','notes','pdfCitation','calculationRef','scenarioId'],'复核记录');
  const taskId=id(row.taskId);if(!taskIds.has(taskId))throw new TypeError('复核记录引用未知任务');
  const outcome=choice(row.outcome,['pass','fail','needs-information'],'复核结论'),evidence=strings(row.evidence??[],'复核证据',20,4000),files=documentIds(row.documentIds,known,'复核文件');
  let pdfCitation;
  if(row.pdfCitation!==undefined){
    const citation=row.pdfCitation;
    object(citation,['documentId','sha256','page','quote','annotationId','region'],'PDF 原文定位');
    const doc=known.get(citation.documentId);
    if(!doc || !files.includes(doc.id) || !doc.originalName.toLowerCase().endsWith('.pdf') || citation.sha256!==doc.sha256)
      throw new TypeError('PDF 引文须指向本条复核关联的原件及对应摘要。');
    if(citation.region!==undefined&&citation.annotationId!==undefined)throw new TypeError('PDF 页内区域只适用于页面正文。');
    pdfCitation={...(citation.region===undefined?{}:{region:normalizeProjectPDFRegion(citation.region)}),documentId:doc.id,sha256:doc.sha256,page:integer(citation.page,'PDF 页序',1),quote:text(citation.quote,'PDF 原文',1000,true),...(citation.annotationId===undefined?{}:{annotationId:id(citation.annotationId,'PDF 批注编号')})};
  }
  let calculationRef;
  if(row.calculationRef!==undefined){
    const ref=object(row.calculationRef,['id','sha256'],'复核关联计算');
    if(typeof ref.sha256!=='string'||!/^[a-f0-9]{64}$/.test(ref.sha256))throw new TypeError('复核关联计算摘要无效');
    calculationRef={id:id(ref.id,'关联计算编号'),sha256:ref.sha256};
  }
  if(outcome==='pass'&&!evidence.length&&!files.length)throw new TypeError('通过的复核记录必须有证据');
  return {id:id(row.id),taskId,...(row.scenarioId===undefined?{}:{scenarioId:id(row.scenarioId,'联审场景编号')}),kind:choice(row.kind??'input-check',['input-check','calculation-check','drawing-check','cad-roundtrip','professional-review'],'复核类型'),outcome,sourceRevision:integer(row.sourceRevision,'复核来源版本',1,sourceRevision),reviewer:text(row.reviewer,'复核人',200,true),reviewedAt:timestamp(row.reviewedAt,'复核时间'),evidence,documentIds:files,...(calculationRef?{calculationRef}:{}),...(pdfCitation?{pdfCitation}:{}),notes:text(row.notes??'','复核备注',6000)};
}

/** Normalize a full versioned JSON document. Unknown fields and unresolved references are rejected. */
export function normalizeProjectDossier(input){
  preflight(input);object(input,['format','schemaVersion','id','name','brief','location','revision','sourceRevision','createdAt','updatedAt','requiredDisciplines','activeModelDocumentId','documents','conditions','requirements','standards','decisions','references','reviews'],'项目资料包');
  if(input.format!==PROJECT_DOSSIER_FORMAT||input.schemaVersion!==PROJECT_DOSSIER_VERSION)throw new RangeError('项目资料格式或版本不支持');
  const revision=integer(input.revision,'项目修订',1),sourceRevision=integer(input.sourceRevision,'项目来源修订',1,revision),createdAt=timestamp(input.createdAt,'建立时间'),updatedAt=timestamp(input.updatedAt,'更新时间');if(updatedAt<createdAt)throw new TypeError('更新时间不能早于建立时间');
  const documents=unique(array(input.documents??[],'文件清单',200).map(normalizeDocument),'文件'),known=new Map(documents.map(row=>[row.id,row])),hashSizes=new Map();
  for(const row of documents){if(hashSizes.has(row.sha256)&&hashSizes.get(row.sha256)!==row.bytes)throw new TypeError('相同文件摘要对应的字节数冲突');hashSizes.set(row.sha256,row.bytes);}
  if(documents.reduce((sum,row)=>sum+row.bytes,0)>4*1024*1024*1024)throw new RangeError('项目附件元数据累计超过 4 GiB');
  const activeModelDocumentId=input.activeModelDocumentId==null?null:id(input.activeModelDocumentId,'当前模型来源文件');if(activeModelDocumentId!==null&&!known.has(activeModelDocumentId))throw new TypeError('当前模型引用不存在的来源文件');
  const reviews=unique(array(input.reviews??[],'复核记录',1000).map(row=>normalizeReview(row,known,sourceRevision)),'复核记录');
  const reviewIndex=new Map(reviews.map(row=>[row.id,row]));
  return {format:PROJECT_DOSSIER_FORMAT,schemaVersion:PROJECT_DOSSIER_VERSION,id:id(input.id),name:text(input.name,'项目名称',500,true),brief:text(input.brief??'','项目委托',30000),location:text(input.location??'','项目地区',500),revision,sourceRevision,createdAt,updatedAt,requiredDisciplines:disciplines(input.requiredDisciplines??all()),activeModelDocumentId,documents,
    conditions:unique(array(input.conditions??[],'项目条件',PROJECT_CONDITION_DEFINITIONS.length).map(row=>normalizeCondition(row,known)),'条件'),
    requirements:unique(array(input.requirements??[],'项目需求',500).map(row=>normalizeRequirement(row,known)),'需求'),
    standards:unique(array(input.standards??[],'设计依据',150).map(row=>normalizeStandard(row,known,sourceRevision,reviewIndex)),'依据'),
    decisions:unique(array(input.decisions??[],'假设与决策',100).map(row=>normalizeDecision(row,known)),'决策'),
    references:unique(array(input.references??[],'对标项目',30).map(row=>normalizeReference(row,known)),'对标项目'),
    reviews};
}
export function createProjectDossier(input={}){
  preflight(input);object(input,['id','name','brief','location','requiredDisciplines','createdAt'],'新项目');
  const createdAt=input.createdAt??new Date().toISOString();
  return normalizeProjectDossier({format:PROJECT_DOSSIER_FORMAT,schemaVersion:1,id:input.id??newId('dossier'),name:input.name??'新建筑项目',brief:input.brief??'',location:input.location??'',revision:1,sourceRevision:1,createdAt,updatedAt:createdAt,requiredDisciplines:input.requiredDisciplines??all(),documents:[],conditions:[],requirements:[],standards:[],decisions:[],references:[],reviews:[]});
}
function mutate(input,edit,{sourceChanged=true,afterChange}={}){
  const dossier=normalizeProjectDossier(input),before=JSON.stringify(dossier);edit(dossier);
  // Reconfirming an unchanged input must not invalidate independent review records.
  const candidate=normalizeProjectDossier(dossier);if(JSON.stringify(candidate)===before)return candidate;
  candidate.revision++;if(sourceChanged)candidate.sourceRevision++;
  afterChange?.(candidate);
  candidate.updatedAt=new Date(Math.max(Date.now(),Date.parse(candidate.updatedAt))).toISOString();return normalizeProjectDossier(candidate);
}
export function addProjectDocument(input,metadata){
  preflight(metadata);return mutate(input,dossier=>dossier.documents.push({...metadata,id:metadata.id??newId('document'),receivedAt:metadata.receivedAt??new Date().toISOString()}));
}
/** Bind the selected reference model to a registered source; changing selection invalidates reviews. */
export function setActiveProjectModel(input,documentId){if(documentId!==null)id(documentId,'当前模型来源文件');return mutate(input,dossier=>{dossier.activeModelDocumentId=documentId;});}
export function setProjectCondition(input,conditionId,value){
  preflight(value);object(value,['value','unit','source','documentIds','status','confirmedBy'],'条件输入');id(conditionId);
  return mutate(input,dossier=>{const index=dossier.conditions.findIndex(row=>row.id===conditionId),row={...value,id:conditionId};if(index<0)dossier.conditions.push(row);else dossier.conditions[index]=row;});
}
export function addProjectRequirement(input,row){preflight(row);return mutate(input,dossier=>dossier.requirements.push({...row,id:row.id??newId('requirement')}));}
export function addProjectStandard(input,row){preflight(row);if(own(row,'history'))throw new TypeError('历史由依据变更生成');return mutate(input,dossier=>dossier.standards.push({...row,id:row.id??newId('standard')}));}
export function addProjectDecision(input,row){preflight(row);return mutate(input,dossier=>dossier.decisions.push({...row,id:row.id??newId('decision')}));}
export function addProjectReference(input,row){preflight(row);return mutate(input,dossier=>dossier.references.push({...row,id:row.id??newId('reference')}));}
export function addProjectReview(input,row){preflight(row);return mutate(input,dossier=>dossier.reviews.push({...row,id:row.id??newId('review'),sourceRevision:row.sourceRevision??dossier.sourceRevision,reviewedAt:row.reviewedAt??new Date().toISOString()}),{sourceChanged:false});}
export function updateProjectDossier(input,changes){
  preflight(changes);object(changes,['name','brief','location','requiredDisciplines'],'项目更新');return mutate(input,dossier=>Object.assign(dossier,changes));
}
export const updateProjectDossierInfo=updateProjectDossier;
function updateRecord(input,collection,recordId,changes){
  preflight(changes);if(!changes||typeof changes!=='object'||Array.isArray(changes))throw new TypeError('记录更新必须为普通对象');
  if(own(changes,'id'))throw new TypeError('不能修改记录 ID');id(recordId);
  return mutate(input,dossier=>{const index=dossier[collection].findIndex(row=>row.id===recordId);if(index<0)throw new RangeError('待更新记录不存在：'+recordId);dossier[collection][index]={...dossier[collection][index],...changes};});
}
export function updateProjectRequirement(input,recordId,changes){return updateRecord(input,'requirements',recordId,changes);}
function downstreamTasks(selected,initial){
  const impacted=new Set(initial);
  let previousSize;
  do {
    previousSize=impacted.size;
    for(const task of selected)if(task.dependencies.some(key=>impacted.has(key)))impacted.add(task.id);
  } while(impacted.size!==previousSize);
  return impacted;
}
function standardImpact(dossier,before,after){
  const disciplineIds=[...new Set([...before.disciplineIds,...after.disciplineIds])];
  const selected=TASKS.filter(task=>task.discipline==='coordination'||dossier.requiredDisciplines.includes(task.discipline));
  const direct=selected.filter(task=>task.id==='intake.standards'||(task.standards&&disciplineIds.includes(task.discipline))).map(task=>task.id);
  // The shared intake task covers every standard. Only propagate discipline-specific dependencies.
  const impacted=downstreamTasks(selected,direct.filter(key=>key!=='intake.standards'));
  const dependent=[...impacted].filter(key=>!direct.includes(key));
  const files=new Set([...before.documentIds,...after.documentIds]);
  const related=dossier.reviews.filter(review=>review.sourceRevision===dossier.sourceRevision&&
    (direct.includes(review.taskId)||impacted.has(review.taskId)||review.documentIds.some(key=>files.has(key))));
  return {disciplineIds,taskIds:direct,dependentTaskIds:dependent,reviewIds:related.map(row=>row.id)};
}
export function updateProjectStandard(input,recordId,changes){
  preflight(changes);
  if(!changes||typeof changes!=='object'||Array.isArray(changes)||own(changes,'id')||own(changes,'history'))throw new TypeError('依据更新不能修改记录 ID 或历史');
  id(recordId);
  let entry;
  return mutate(input,dossier=>{
    const index=dossier.standards.findIndex(row=>row.id===recordId);
    if(index<0)throw new RangeError('待更新记录不存在：'+recordId);
    const {history,...before}=dossier.standards[index];
    const proposed={...before,...changes};
    // Checking the same boxes in a different DOM order must not retire a review.
    for(const key of ['disciplineIds','documentIds']){
      if(Array.isArray(proposed[key])&&JSON.stringify([...proposed[key]].sort())===JSON.stringify([...before[key]].sort()))proposed[key]=before[key];
    }
    const known=new Map(dossier.documents.map(doc=>[doc.id,doc]));
    const identity=standardFields({...proposed,applicability:'unconfirmed'},known);
    const basisKeys=['title','code','edition','region','effectiveDate','source','disciplineIds','documentIds'];
    if(before.applicability!=='unconfirmed'&&basisKeys.some(key=>JSON.stringify(before[key])!==JSON.stringify(identity[key]))){
      proposed.applicability='unconfirmed';
      proposed.confirmedBy='';
      if(proposed.rationale===before.rationale)proposed.rationale='';
    }
    const after=standardFields(proposed,known);
    if(JSON.stringify(before)===JSON.stringify(after))return;
    entry={throughRevision:dossier.sourceRevision,basis:before,...standardImpact(dossier,before,after)};
    dossier.standards[index]=history?{...after,history}:after;
  },{afterChange:dossier=>{
    const row=dossier.standards.find(standard=>standard.id===recordId);
    row.history=[...(row.history??[]),entry];
  }});
}
export function updateProjectDecision(input,recordId,changes){return updateRecord(input,'decisions',recordId,changes);}
export function updateProjectReference(input,recordId,changes){return updateRecord(input,'references',recordId,changes);}

const blocker=(kind,id,label,message)=>({kind,id,label,message});
const relevant=(ids,required)=>ids.some(id=>required.includes(id));
function context(input){
  const dossier=normalizeProjectDossier(input),conditions=new Map(dossier.conditions.map(row=>[row.id,row])),roles=new Map(PROJECT_DOCUMENT_ROLES.map(role=>[role.id,dossier.documents.filter(row=>row.role===role.id)]));
  const reviews=dossier.reviews.map(row=>({...row,current:row.sourceRevision===dossier.sourceRevision,status:row.sourceRevision===dossier.sourceRevision?'recorded':'stale',identityVerified:false,evidenceIndependentlyVerified:false}));
  // Insertion order is the immutable record order; timestamps supplied by callers never override it.
  const latestReviews=new Map(),currentChecks=new Map(),scenarios=new Map();
  for(const row of reviews){
    // Only a check of the same scope and result can supersede a finding.
    if(row.current){
      if(!row.scenarioId)latestReviews.set(row.taskId,row);
      if(!currentChecks.has(row.taskId))currentChecks.set(row.taskId,new Map());
      const scope=JSON.stringify([row.scenarioId??null,row.kind,row.calculationRef?.id,row.calculationRef?.sha256]);
      currentChecks.get(row.taskId).set(scope,row);
    }
    if(!row.scenarioId)continue;
    if(!scenarios.has(row.scenarioId))scenarios.set(row.scenarioId,{id:row.scenarioId,reviews:[]});
    const {id,taskId,kind,outcome,sourceRevision,current,status}=row;
    scenarios.get(row.scenarioId).reviews.push({id,taskId,kind,outcome,sourceRevision,current,status});
  }
  const openChecks=new Map();
  for(const [taskId,records] of currentChecks){
    const open=[...records.values()].filter(row=>row.outcome!=='pass');
    if(open.length)openChecks.set(taskId,open);
  }
  return {dossier,conditions,roles,reviews,latestReviews,openChecks,scenarios:[...scenarios.values()]};
}
function conditionBlocker(key,state){
  const definition=definitions.get(key),row=state.conditions.get(key);
  if(!row||!hasValue(row.value))return blocker('condition',key,definition.label,'尚未提供具体条件；不能以案例参数或默认值代替。');
  if(row.status!=='confirmed')return blocker('condition',key,definition.label,'已有录入值，仍需核对来源并由责任人确认。');
  return null;
}
function requirementBlockers(dossier,ids){return ids.filter(discipline=>!dossier.requirements.some(row=>row.disciplineIds.includes(discipline)&&row.status==='confirmed')).map(discipline=>blocker('requirement','requirements-'+discipline,PROJECT_DISCIPLINES.find(row=>row.id===discipline).label+'需求验收','缺少已确认且具有来源和验收标准的本专业需求。'));}
function standardBlockers(dossier,ids){return ids.filter(discipline=>!dossier.standards.some(row=>row.disciplineIds.includes(discipline)&&row.applicability==='applicable')).map(discipline=>blocker('standard','standards-'+discipline,PROJECT_DISCIPLINES.find(row=>row.id===discipline).label+'设计依据','尚未记录经确认适用的版本、地区、施行日期和来源；登记本身不证明规范校核已实现。'));}
function referenceReadiness(reference){
  const gaps=[...reference.gaps];
  if(reference.builtStatus!=='evidence-recorded')gaps.push('尚未记录可追溯的项目建成依据');
  if(!['applicable','partial'].includes(reference.applicability))gaps.push('尚未确认本项目对标适用范围');
  if(reference.confidence==='unassessed')gaps.push('尚未记录资料可信程度及理由');
  const baselineComplete=gaps.length===0;
  for(const aspect of PROJECT_REFERENCE_ASPECTS.filter(row=>row.id!=='location'))if(!reference.comparisons.some(row=>row.aspect===aspect.id&&row.match!=='unknown'))gaps.push('未完成对标维度：'+aspect.label);
  return {...reference,assessmentStatus:gaps.length?baselineComplete?'partial':'incomplete':'recorded',recordedGaps:[...new Set(gaps)],engineeringTransferApproved:false};
}
function referenceCoverage(dossier){
  const required=dossier.requiredDisciplines,aspects=['use','scale','standards'];
  if(required.some(id=>['site','architecture','hvac'].includes(id)))aspects.push('climate');
  if(required.includes('structure'))aspects.push('structure');
  if(required.some(id=>['hvac','plumbing','fire','electrical','intelligent'].includes(id)))aspects.push('systems');
  if(required.includes('cost'))aspects.push('budget');
  const eligible=dossier.references.filter(row=>relevant(row.disciplineIds,required)&&row.builtStatus==='evidence-recorded'&&['applicable','partial'].includes(row.applicability)&&row.confidence!=='unassessed'&&row.gaps.length===0);
  const covered=aspects.filter(aspect=>eligible.some(reference=>reference.comparisons.some(row=>row.aspect===aspect&&row.match!=='unknown'))),missing=aspects.filter(aspect=>!covered.includes(aspect));
  return {status:eligible.length&&!missing.length?'recorded':'incomplete',requiredAspects:aspects,coveredAspects:covered,missingAspects:missing,eligibleReferenceIds:eligible.map(row=>row.id),engineeringTransferApproved:false};
}
function plan(state){
  const {dossier,roles,latestReviews,openChecks}=state,required=dossier.requiredDisciplines;
  const selected=TASKS.filter(row=>row.discipline==='coordination'||required.includes(row.discipline)),selectedIds=new Set(selected.map(row=>row.id));
  const reviewImpact=downstreamTasks(selected,[...openChecks.keys()].filter(key=>selectedIds.has(key)));
  const tasks=selected.map(definition=>{
    const blocks=[];
    for(const key of definition.conditions){const issue=conditionBlocker(key,state);if(issue)blocks.push(issue);}
    for(const role of definition.roles)if(!roles.get(role)?.some(row=>row.bytes>0))blocks.push(blocker('document',role,PROJECT_DOCUMENT_ROLES.find(row=>row.id===role).label,'没有登记非空的来源文件；文件名和摘要不代表内容已经解析。'));
    if(definition.id==='intake.requirements')blocks.push(...requirementBlockers(dossier,required));
    if(definition.id==='intake.reference'&&referenceCoverage(dossier).status!=='recorded')blocks.push(blocker('reference','reference-assessment','已建项目对标','一个或多个案例合计仍未覆盖所需比较维度，或缺少建成依据、适用性与资料缺口处理。'));
    if(definition.id==='intake.standards')blocks.push(...standardBlockers(dossier,required.filter(id=>!['cad','cost'].includes(id))));
    if(definition.standards&&definition.discipline!=='coordination')blocks.push(...standardBlockers(dossier,[definition.discipline]));
    const dependencies=definition.dependencies.filter(key=>selectedIds.has(key));
    for(const dependency of dependencies){
      const open=reviewImpact.has(dependency);
      if(open||latestReviews.get(dependency)?.outcome!=='pass')blocks.push(blocker('dependency',dependency,TASKS.find(row=>row.id===dependency).title,open?'前置任务或其上游仍有本版复核问题。':'前置任务没有与当前项目来源修订一致的通过记录及证据。'));
    }
    const excludedDependencies=definition.dependencies.filter(key=>!selectedIds.has(key));
    for(const dependency of excludedDependencies)blocks.push(blocker('scope-dependency',dependency,TASKS.find(row=>row.id===dependency).title,'前置专业不在本次委托范围内；须补充其交付输入或调整专业范围，不能静默跳过。'));
    const capability={mode:definition.capability,available:definition.capability==='builtin',scope:definition.scope||'此步骤需要外部已验收专业工具与责任人；平台只登记计划和证据。',validatedForThisProject:false};
    if(!capability.available)blocks.push(blocker('capability','capability-'+definition.id,'专业能力与验证','需接入对应专业工具或责任人，并留存本项目的执行与复核证据。'));
    const review=latestReviews.get(definition.id)??null;
    const scoped=openChecks.get(definition.id)??[];
    for(const row of scoped){
      const scope=row.scenarioId?'联审场景 '+row.scenarioId:'任务复核';
      blocks.push(blocker(row.scenarioId?'scenario-review':'task-review',row.id,
        scope+' · '+row.kind+' · '+row.id,row.outcome==='fail'?'本版复核未通过。':'本版复核仍需补充资料。'));
    }
    const inputBlockers=blocks.filter(row=>row.kind!=='capability');
    let status=inputBlockers.length?'blocked':capability.available?'ready':'needs-capability';
    if(scoped.some(row=>row.outcome==='fail'))status='needs-rework';
    else if(review?.outcome==='pass'&&!reviewImpact.has(definition.id))status='evidence-recorded';
    return {id:definition.id,discipline:definition.discipline,title:definition.title,status,dependencies,excludedDependencies,blockers:blocks,deliverables:[...definition.deliverables],capability,execution:'not-executed-by-this-module',review,unresolvedBlockers:blocks.length,engineeringApproved:false};
  });
  const disciplinesOut=required.map(id=>({id,label:PROJECT_DISCIPLINES.find(row=>row.id===id).label,tasks:tasks.filter(row=>row.discipline===id).map(row=>row.id),deliverables:tasks.filter(row=>row.discipline===id).flatMap(row=>row.deliverables),readyTasks:tasks.filter(row=>row.discipline===id&&row.status==='ready').length,blockedTasks:tasks.filter(row=>row.discipline===id&&row.blockers.length).length}));
  return {format:'tensorarchitect-project-plan',schemaVersion:1,dossierId:dossier.id,sourceRevision:dossier.sourceRevision,tasks,disciplines:disciplinesOut,summary:{tasks:tasks.length,ready:tasks.filter(row=>row.status==='ready').length,blocked:tasks.filter(row=>row.status==='blocked').length,needsCapability:tasks.filter(row=>row.status==='needs-capability').length,evidenceRecorded:tasks.filter(row=>row.status==='evidence-recorded').length,capabilityGaps:tasks.filter(row=>!row.capability.available).length},engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
export function planProjectDisciplines(input){return plan(context(input));}
export function analyzeProjectDossier(input){
  const state=context(input),{dossier}=state,required=dossier.requiredDisciplines,planning=plan(state),missingInputs=[];
  const conditions=PROJECT_CONDITION_DEFINITIONS.filter(row=>relevant(row.disciplineIds,required)).map(definition=>{const entry=state.conditions.get(definition.id)??null,issue=conditionBlocker(definition.id,state);if(issue)missingInputs.push(issue);return {...definition,entry,status:!entry||!hasValue(entry.value)?'missing':entry.status};});
  const requiredRoles=['concept-model','design-brief',...(required.includes('site')?['site-survey','planning-approval']:[]),...(required.includes('structure')?['geotechnical-report']:[]),...(required.some(id=>['hvac','plumbing','electrical','fire'].includes(id))?['utility-conditions']:[]),...(required.includes('cad')?['cad-standard']:[])];
  const documentInventory=PROJECT_DOCUMENT_ROLES.map(role=>{const files=state.roles.get(role.id),nonempty=files.some(row=>row.bytes>0),isRequired=requiredRoles.includes(role.id);if(isRequired&&!nonempty)missingInputs.push(blocker('document',role.id,role.label,'缺少原始文件；空文件不能满足资料要求。'));return {...role,required:isRequired,files:files.map(row=>row.id),bytes:files.reduce((sum,row)=>sum+row.bytes,0),status:nonempty?'metadata-recorded':files.length?'empty-files':'missing',contentVerified:false};});
  missingInputs.push(...requirementBlockers(dossier,required),...standardBlockers(dossier,required.filter(id=>!['cad','cost'].includes(id))));
  for(const decision of dossier.decisions.filter(row=>row.status==='proposed'))missingInputs.push(blocker('decision',decision.id,decision.title,'此项仍为未经确认的假设或待决事项。'));
  const references=dossier.references.map(referenceReadiness),coverage=referenceCoverage(dossier);
  if(coverage.status!=='recorded')missingInputs.push(blocker('reference','reference-assessment','已建项目对标','一个或多个案例合计尚未形成有证据的比较维度覆盖；已知缺口继续保留。'));
  return {format:'tensorarchitect-project-readiness',schemaVersion:1,dossierId:dossier.id,revision:dossier.revision,sourceRevision:dossier.sourceRevision,stage:'preparation',conditions,documentInventory,requirements:dossier.requirements,standards:dossier.standards,decisions:dossier.decisions,references,referenceCoverage:coverage,reviews:state.reviews,...(state.scenarios.length?{reviewScenarios:state.scenarios}:{}),missingInputs,planning,
    summary:{documents:dossier.documents.length,requirements:dossier.requirements.length,requiredDisciplines:required.length,confirmedConditions:conditions.filter(row=>row.status==='confirmed').length,missingConditions:conditions.filter(row=>row.status!=='confirmed').length,missingInputs:missingInputs.length,staleReviews:state.reviews.filter(row=>!row.current).length,...planning.summary},
    inputRecordsComplete:missingInputs.length===0,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,
    limitations:['附件只登记原始名称、字节数和 SHA-256；本模块不读取或验证附件的工程内容。','已确认条件、依据适用性及复核记录来自录入者，不代表已认证身份、独立验真或专业签审。','复核记录仅绑定来源修订；修改模型元数据、任务书、条件、标准、假设或对标资料会使既有复核过期。','任务状态 ready 仅表示可启动该步骤；evidence-recorded 表示有录入证据，专业能力缺口与其他阻塞仍保留。','对标项目的高可信标签不替代本项目计算；未知信息不填为零，也不以案例参数补齐。','本模块不会生成结构或机电计算结果、完整施工图或原生 DWG；最终工程交付状态始终保留未批准。']};
}
/** JSON export contains the complete dossier, not attachments or invented design deliverables. */
export function exportProjectDossier(input){return JSON.stringify(normalizeProjectDossier(input),null,2)+'\n';}
