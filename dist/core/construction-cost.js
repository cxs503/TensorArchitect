/** Explicit, revision-bound project costing. Amounts are not code-compliance results. */
import {normalizeBuildingProject,buildingProjectKey} from './building-project.js';
import {listBimObjects} from './bim-model.js';
import {isQuantityReviewOnly} from './bim-schema.js';
import {calculateCostItems} from './bim-lifecycle.js';
import {normalizeLifecycle} from './bim-engineering-schema.js';
import {stableEngineeringHash} from './bim-engineering-math.js';
import {priceBimMeasurement} from './bim-measurement.js';

export const CONSTRUCTION_DISCIPLINE_IDS=Object.freeze(['architecture','structure','hvac','electrical','low-voltage','fire','plumbing','general']);
const CURRENCIES=['CNY','USD','EUR','GBP','JPY','HKD'];
const own=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
const plain=(value,label)=>{if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new TypeError(label+' 必须为普通对象');return value;};
const keys=(value,allowed,label)=>{plain(value,label);for(const key of Object.keys(value))if(!allowed.includes(key))throw new TypeError(label+' 含未知字段 '+key);};
const text=(value,label,max=2000)=>{if(typeof value!=='string'||value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))throw new TypeError(label+' 文本无效');return value.trim();};
const choice=(value,allowed,label)=>{if(!allowed.includes(value))throw new RangeError(label+' 不在支持范围');return value;};
const number=(value,label)=>{if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1e15)throw new RangeError(label+' 必须为非负有限数');return Object.is(value,-0)?0:value;};
const nullableNumber=(value,label)=>value==null?null:number(value,label);
function date(value,label){if(value==null||value==='')return null;if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw new RangeError(label+' 须为有效 YYYY-MM-DD 日期');return value;}
const sourceKey=value=>value==null?null:text(value,'来源项目指纹',500);
const CORE_KEYS=['id','name','objectIds','unit','quantity','unitRate','currency','kind','quantitySource','factor'];
const EXTRA_KEYS=['discipline','priceSource','priceDate','measurementBasis','scopeCode','sourceProjectKey'];
const core=item=>Object.fromEntries(CORE_KEYS.map(key=>[key,item[key]]));
const lifecycle=items=>({startDate:'2026-01-01',tasks:[],costItems:items,assets:[]});

/** Imported lifecycle rows retain unknown provenance. New manual rows bind to the supplied project. */
export function normalizeConstructionBudget(input={},project=null,{sourceProjectKey}={}){
  keys(input,['currency','limit','stage','scope','scopeDeclaredComplete','measurementMode','items','sourceProjectKey'],'工程预算');
  const p=project?normalizeBuildingProject(project):null;
  const currentKey=p?buildingProjectKey(p):null;
  const binding=own(input,'sourceProjectKey')?sourceKey(input.sourceProjectKey):sourceKey(sourceProjectKey!==undefined?sourceProjectKey:currentKey);
  const currency=choice(input.currency??p?.bim?.settings.currency??'CNY',CURRENCIES,'预算币种');
  const imported=!own(input,'items');
  const rows=imported?(p?.bim?.engineering?.lifecycle.costItems??[]).map(item=>({...item,discipline:'general',priceSource:'',priceDate:null,measurementBasis:'',scopeCode:'',sourceProjectKey:null})):input.items;
  if(!Array.isArray(rows)||rows.length>1000)throw new RangeError('工程预算最多 1000 个清单项');
  const items=rows.map(item=>{
    keys(item,[...CORE_KEYS,...EXTRA_KEYS],'工程预算清单');
    const base=normalizeLifecycle(lifecycle([{...Object.fromEntries(CORE_KEYS.filter(key=>own(item,key)).map(key=>[key,item[key]])),currency:item.currency??currency}])).costItems[0];
    if(new Set(base.objectIds).size!==base.objectIds.length)throw new RangeError('计价构件不得重复引用');
    return {...base,discipline:choice(item.discipline??'general',CONSTRUCTION_DISCIPLINE_IDS,'计价专业'),priceSource:text(item.priceSource??'','单价来源'),priceDate:date(item.priceDate,'单价日期'),measurementBasis:text(item.measurementBasis??'','计量依据',4000),scopeCode:text(item.scopeCode??'','费用范围代码',160),sourceProjectKey:own(item,'sourceProjectKey')?sourceKey(item.sourceProjectKey):binding};
  });
  if(new Set(items.map(item=>item.id)).size!==items.length)throw new RangeError('工程预算清单 ID 重复');
  const complete=input.scopeDeclaredComplete??false;if(typeof complete!=='boolean')throw new TypeError('预算范围声明须为布尔值');
  return {currency,limit:nullableNumber(input.limit,'预算上限'),stage:choice(input.stage??'drawing-budget',['estimate','design-estimate','drawing-budget'],'预算阶段'),scope:text(input.scope??'','预算范围',4000),scopeDeclaredComplete:complete,measurementMode:choice(input.measurementMode??'raw',['raw','project-deduction'],'计量方式'),sourceProjectKey:binding,items};
}

function compatibleUnit(source,unit){
  const normalized=unit.trim().toLowerCase();
  if(source==='manual')return true;
  if(source==='length')return ['m','米'].includes(normalized);
  if(source==='area')return ['m²','m2','㎡','平方米'].includes(normalized);
  if(source==='netVolume')return ['m³','m3','立方米'].includes(normalized);
  if(source==='mass')return ['kg','千克','公斤'].includes(normalized);
  return ['个','项','台','套','件','樘','根','组','count','each','ea'].includes(normalized);
}

function allocatedVolume(project,item,objects,measurement){
  const reasons=[],fail=(code,message)=>reasons.push({code,message});
  if(!measurement||measurement.projectId!==project.id||measurement.projectRevision!==project.revision||measurement.projectKey!==buildingProjectKey(project))fail('measurement-missing-or-stale','缺少与当前项目一致的构件扣减计量报告。');
  else {
    const {reportKey,...payload}=measurement;
    if(reportKey!==stableEngineeringHash(payload)||measurement.method!=='sequential-convex-polyhedron-subtraction')fail('measurement-invalid','计量报告内容或方法无法核实。');
    if(!measurement.rule?.confirmed)fail('measurement-unconfirmed','项目人员尚未确认计量优先级及其依据。');
    if(!reasons.length)try{priceBimMeasurement(project,measurement);}catch(error){fail('measurement-invalid',String(error.message));}
  }
  if(reasons.length)return {quantity:null,reasons};
  const byObject=new Map(objects.map(object=>[object.id,object])),byMeasurement=new Map(measurement.rows.map(row=>[row.id,row]));
  const selected=item.objectIds.map(id=>({object:byObject.get(id),row:byMeasurement.get(id)}));
  if(!selected.length||selected.some(value=>!value.object||!value.row||value.row.status!=='measured'))fail('measurement-incomplete','清单项含未计量、外部参考、非实体或不支持扣减的对象。');
  if(selected.some(value=>value.object?.materialLayers?.length>1))fail('layered-measurement-unsupported','整体扣减未提供各材料层独立数量，不自动按比例折算。');
  const materials=new Set(selected.filter(value=>value.object).map(value=>value.object.materialLayers?.length===1?value.object.materialLayers[0].materialId:value.object.materialId??null));
  if(materials.size>1)fail('mixed-material-measurement','清单项混合了不同材料，无法自动套用统一体积单价。');
  return {quantity:reasons.length?null:selected.reduce((sum,value)=>sum+value.row.measuredNetVolume,0),reasons};
}

/** knownCost is a subtotal; totalCost and remaining are null until the declared scope is complete. */
export function calculateConstructionBudget(project,input={},options={}){
  const p=normalizeBuildingProject(project),projectKey=buildingProjectKey(p),budget=normalizeConstructionBudget(input,p,{sourceProjectKey:options.sourceProjectKey}),nativeObjects=listBimObjects(p),objects=options.objects??nativeObjects;
  const raw=calculateCostItems(lifecycle(budget.items.map(core)),objects),byId=new Map(raw.rows.map(row=>[row.id,row]));
  const reviewOnlyIds=new Set([...nativeObjects,...objects].filter(isQuantityReviewOnly).map(o=>o.id));
  // A nonempty scope code identifies the same declared cost scope across disciplines.
  // Do not choose a winning owner or silently count an overlapping grouped item.
  const scopes=new Map(),overlaps=new Set();
  for(const item of budget.items)if(item.scopeCode)for(const objectId of item.objectIds){
    const key=JSON.stringify([objectId,item.kind,item.scopeCode]),prior=scopes.get(key);
    if(prior!==undefined){overlaps.add(prior);overlaps.add(item.id);}else scopes.set(key,item.id);
  }
  // Missing scope cannot establish disjoint costs across disciplines for the same object/kind.
  // Preserve legacy single-discipline rows; never infer a scope or choose a winning owner.
  const claims=new Map(),unresolved=new Set();
  for(const item of budget.items)for(const objectId of item.objectIds){
    const key=JSON.stringify([objectId,item.kind]);
    if(!claims.has(key))claims.set(key,{rows:[],disciplines:new Set(),unscoped:new Set()});
    const group=claims.get(key);group.rows.push(item);group.disciplines.add(item.discipline);
    if(!item.scopeCode)group.unscoped.add(item.discipline);
  }
  for(const group of claims.values())if(group.disciplines.size>1&&group.unscoped.size)for(const item of group.rows){
    if(!item.scopeCode||[...group.unscoped].some(discipline=>discipline!==item.discipline))unresolved.add(item.id);
  }
  const rows=budget.items.map(item=>{
    const result=byId.get(item.id),reasons=[],add=(code,message)=>reasons.push({code,message});
    let quantity=result.baseQuantity;
    if(item.quantitySource==='manual'){
      if(item.sourceProjectKey===null)add('manual-quantity-unbound','人工数量尚未绑定到核对时的项目版本。');
      else if(item.sourceProjectKey!==projectKey){add('manual-quantity-stale','项目已变化，人工数量需重新核对。');quantity=null;}
    }
    if(item.quantitySource==='netVolume'&&budget.measurementMode==='project-deduction'){
      const allocated=allocatedVolume(p,item,objects,options.measurement);quantity=allocated.quantity;reasons.push(...allocated.reasons);
    }
    const reviewOnlyRefs=item.objectIds.filter(id=>reviewOnlyIds.has(id));
    if(reviewOnlyRefs.length){quantity=null;add('review-only-objects','清单含不可正式计量的待审构件，未计入正式预算。');}
    if(!compatibleUnit(item.quantitySource,item.unit)){add('quantity-unit-mismatch','自动数量来源与单位不一致；未进行隐式换算。');quantity=null;}
    if(result.missingObjectIds.length)add('missing-objects','清单关联的构件不存在：'+result.missingObjectIds.join(', '));
    if(quantity===null)add('quantity-unknown','本清单的完整数量未知。');
    if(item.unitRate===null)add('unit-rate-unknown','尚未提供单价。');
    if(!item.priceSource)add('price-source-missing','尚未记录单价来源。');
    if(!item.priceDate)add('price-date-missing','尚未记录单价适用日期。');
    if(!item.measurementBasis)add('measurement-basis-missing','尚未记录本清单的计量口径。');
    if(overlaps.has(item.id))add('overlapping-cost-scope','同一构件、费用类型和范围代码存在重复清单；请合并相同项或确认唯一计价归属。');
    if(unresolved.has(item.id))add('unresolved-cost-scope','同一构件和费用类型存在跨专业清单且费用范围未明确；需确认互斥范围或唯一计价归属。');
    const adjusted=quantity===null?null:quantity*item.factor,amount=adjusted===null||item.unitRate===null||overlaps.has(item.id)||unresolved.has(item.id)?null:adjusted*item.unitRate;
    if(amount!==null&&!Number.isFinite(amount))throw new RangeError('清单金额溢出');
    return {...item,baseQuantity:quantity,calculatedQuantity:adjusted,cost:amount,missingObjectIds:result.missingObjectIds,status:reasons.some(reason=>reason.code==='manual-quantity-stale')?'stale':reasons.length?'incomplete':'priced',reasons,quantityMethod:item.quantitySource==='manual'?'explicit-manual':item.quantitySource==='netVolume'&&budget.measurementMode==='project-deduction'?'project-deduction':'native-bim-geometry'};
  });
  const totals=[...new Set(rows.map(row=>row.currency))].map(currency=>{
    const selected=rows.filter(row=>row.currency===currency),complete=selected.every(row=>row.status==='priced');
    return {currency,knownCost:selected.reduce((sum,row)=>sum+(row.cost??0),0),totalCost:complete?selected.reduce((sum,row)=>sum+row.cost,0):null,complete,unpricedCount:selected.filter(row=>row.cost===null).length,incompleteCount:selected.filter(row=>row.status!=='priced').length};
  });
  const required=options.requiredDisciplines??[];if(!Array.isArray(required)||required.some(id=>!CONSTRUCTION_DISCIPLINE_IDS.includes(id))||new Set(required).size!==required.length)throw new RangeError('预算专业范围无效');
  const byDiscipline=CONSTRUCTION_DISCIPLINE_IDS.map(discipline=>{
    const selected=rows.filter(row=>row.discipline===discipline),currencyRows=selected.filter(row=>row.currency===budget.currency);
    const complete=selected.length>0&&selected.every(row=>row.status==='priced'&&row.currency===budget.currency);
    return {id:discipline,discipline,required:required.includes(discipline),rowCount:selected.length,currency:budget.currency,knownCost:currencyRows.reduce((sum,row)=>sum+(row.cost??0),0),totalCost:complete?currencyRows.reduce((sum,row)=>sum+row.cost,0):null,complete,status:!selected.length?'not-configured':complete?'priced':'incomplete'};
  });
  const missing=rows.flatMap(row=>row.reasons.map(reason=>({itemId:row.id,discipline:row.discipline,...reason})));
  if(!rows.length)missing.push({code:'no-cost-items',message:'尚无工程预算清单。'});
  if(!budget.scope)missing.push({code:'scope-missing',message:'尚未说明预算包含与排除的费用范围。'});
  if(!budget.scopeDeclaredComplete)missing.push({code:'scope-unconfirmed',message:'预算范围尚未声明完整。'});
  if(budget.scopeDeclaredComplete&&reviewOnlyIds.size)missing.push({code:'review-only-scope-unresolved',message:'当前模型含不可正式计量的待审构件，未确认适用计价范围，不得声明完整预算；已计算独立清单小计仍保留。',objectIds:[...reviewOnlyIds]});
  if(budget.scopeDeclaredComplete&&budget.sourceProjectKey!==projectKey)missing.push({code:'budget-scope-stale',message:'预算范围完整声明未绑定当前项目，需核对新增、删除及变更对象后重新确认。'});
  for(const discipline of byDiscipline.filter(row=>row.required&&!row.rowCount))missing.push({code:'discipline-cost-missing',discipline:discipline.id,message:'所要求专业尚未提供清单；不能视为零成本。'});
  if(rows.some(row=>row.currency!==budget.currency))missing.push({code:'currency-mismatch',message:'清单存在其他币种，未换汇或合并为预算总价。'});
  const knownCost=rows.filter(row=>row.currency===budget.currency).reduce((sum,row)=>sum+(row.cost??0),0),complete=missing.length===0;
  const totalCost=complete?knownCost:null,over=budget.limit!==null&&knownCost>budget.limit;
  const status=over?'over-budget':!complete?'incomplete':budget.limit===null?'no-limit':'within-budget';
  return {format:'tensorarchitect-construction-budget',schemaVersion:1,projectId:p.id,projectRevision:p.revision,projectKey,status,currency:budget.currency,limit:budget.limit,stage:budget.stage,scope:budget.scope,scopeDeclaredComplete:budget.scopeDeclaredComplete,measurementMode:budget.measurementMode,knownCost,totalCost,complete,remaining:totalCost!==null&&budget.limit!==null?budget.limit-totalCost:null,knownOverrun:over?knownCost-budget.limit:0,rows,byDiscipline,totals,missing,regulatoryComplianceChecked:false,assumptions:['knownCost 仅为本币种已计算金额小计；未知或缺失费用不会作为零金额通过预算。','预算范围完整声明不等于工程合规或第三方造价审定。','原始几何计量按构件分别计算；未自动执行法定清单扣减、税费、汇率、钢筋或措施项目规则。','构件优先扣减仅在显式选择、报告有效且项目规则已确认时使用；材料分层、未知实体及外部模型可能不支持。','单价、数量乘数、费用范围和时间依据均来自明确输入。']};
}

export function exportConstructionBudgetCSV(report){
  const escape=value=>'"'+String(value??'').replace(/"/g,'""')+'"';
  const rows=[['清单ID','名称','专业','数量来源','计量方式','数量','单位','单价','币种','已计算金额','状态','单价来源','单价日期','计量依据','关联构件','待补事项','费用范围代码','清单来源版本键','项目编号','模型修订','模型版本键']];
  for(const row of report.rows)rows.push([row.id,row.name,row.discipline,row.quantitySource,row.quantityMethod,row.calculatedQuantity,row.unit,row.unitRate,row.currency,row.cost,row.status,row.priceSource,row.priceDate,row.measurementBasis,row.objectIds.join(';'),row.reasons.map(reason=>reason.message).join(';'),row.scopeCode,row.sourceProjectKey,report.projectId,report.projectRevision,report.projectKey]);
  return '\ufeff'+rows.map(row=>row.map(escape).join(',')).join('\r\n')+'\r\n';
}
