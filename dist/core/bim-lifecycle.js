/** Calendar-day CPM, explicit line-item quantities, and object-linked maintenance records. */
import {normalizeLifecycle,engineeringNumber} from './bim-engineering-schema.js';
import {isQuantityReviewOnly} from './bim-schema.js';
import {stableEngineeringHash} from './bim-engineering-math.js';

const DAY=86400000;
const dateAt=(start,days)=>new Date(Date.parse(start+'T00:00:00Z')+days*DAY).toISOString();
export function analyzeConstructionSchedule(input,{atDay=0}={}){
  const lifecycle=normalizeLifecycle(input);engineeringNumber(atDay,'计划观察日',0,365000);
  const tasks=lifecycle.tasks,byId=new Map(tasks.map(t=>[t.id,t])),successors=new Map(tasks.map(t=>[t.id,[]])),indegree=new Map(tasks.map(t=>[t.id,t.dependencies.length]));
  for(const t of tasks)for(const d of t.dependencies)successors.get(d.taskId).push({taskId:t.id,lagDays:d.lagDays});
  const queue=tasks.filter(t=>!t.dependencies.length).map(t=>t.id),order=[];for(let i=0;i<queue.length;i++){const id=queue[i];order.push(id);for(const next of successors.get(id)){indegree.set(next.taskId,indegree.get(next.taskId)-1);if(!indegree.get(next.taskId))queue.push(next.taskId);}}
  if(order.length!==tasks.length)throw new RangeError('施工任务前置关系存在循环；未生成虚假的进度结果。');
  const times=new Map();for(const id of order){const t=byId.get(id),earlyStart=Math.max(0,...t.dependencies.map(d=>times.get(d.taskId).earlyFinish+d.lagDays));times.set(id,{earlyStart,earlyFinish:earlyStart+t.durationDays});}
  const durationDays=Math.max(0,...[...times.values()].map(t=>t.earlyFinish));
  for(const id of [...order].reverse()){const t=byId.get(id),next=successors.get(id),lateFinish=next.length?Math.min(...next.map(s=>times.get(s.taskId).lateStart-s.lagDays)):durationDays;Object.assign(times.get(id),{lateFinish,lateStart:lateFinish-t.durationDays});}
  const rows=tasks.map(t=>{const time=times.get(t.id),float=Math.max(0,time.lateStart-time.earlyStart),plannedState=atDay<time.earlyStart?'not-started':atDay>=time.earlyFinish?'complete':'in-progress';return {...t,...time,totalFloatDays:float,critical:float<1e-8,startAt:dateAt(lifecycle.startDate,time.earlyStart),finishAt:dateAt(lifecycle.startDate,time.earlyFinish),plannedState,actualState:t.percentComplete===100?'complete':t.percentComplete===0?'not-started':'in-progress'};});
  const criticalIds=new Set(rows.filter(t=>t.critical).map(t=>t.id)),criticalLinks=rows.filter(t=>t.critical).flatMap(t=>t.dependencies.filter(d=>criticalIds.has(d.taskId)&&Math.abs(t.earlyStart-times.get(d.taskId).earlyFinish-d.lagDays)<1e-8).map(d=>({from:d.taskId,to:t.id,lagDays:d.lagDays}))),criticalPaths=[];let criticalPathsTruncated=false;
  const visit=(id,path)=>{if(criticalPathsTruncated)return;const next=criticalLinks.filter(e=>e.from===id);if(!next.length){if(criticalPaths.length===32){criticalPathsTruncated=true;return;}criticalPaths.push([...path,id]);return;}for(const link of next)visit(link.to,[...path,id]);};for(const id of criticalIds)if(!criticalLinks.some(e=>e.to===id))visit(id,[]);
  const objectStates=new Map();for(const t of rows)for(const id of t.objectIds){if(!objectStates.has(id))objectStates.set(id,[]);objectStates.get(id).push({taskId:t.id,plannedState:t.plannedState,actualState:t.actualState,percentComplete:t.percentComplete});}
  return {status:tasks.length?'calculated':'not-configured',method:'finish-to-start CPM; elapsed calendar days; nonnegative lags',durationDays,startDate:lifecycle.startDate,finishAt:dateAt(lifecycle.startDate,durationDays),atDay,atDate:dateAt(lifecycle.startDate,atDay),criticalTaskIds:[...criticalIds],criticalLinks,criticalPaths,criticalPathsTruncated,tasks:rows,objectStates:[...objectStates].map(([objectId,taskStates])=>({objectId,tasks:taskStates,plannedState:taskStates.every(t=>t.plannedState==='complete')?'complete':taskStates.some(t=>t.plannedState!=='not-started')?'in-progress':'not-started',actualState:taskStates.every(t=>t.actualState==='complete')?'complete':taskStates.some(t=>t.actualState!=='not-started')?'in-progress':'not-started'})),limitations:['工作日历、资源平衡、采购约束及概率工期尚未参与 CPM。','计划状态和人工记录的实际完成率分别保留。']};
}

export function calculateCostItems(input,objects=[]){
  const lifecycle=normalizeLifecycle(input),byId=new Map(objects.map(o=>[o.id,o]));
  const rows=lifecycle.costItems.map(item=>{const missing=[],selected=item.objectIds.map(id=>{const o=byId.get(id);if(!o)missing.push(id);return o;});let quantity=item.quantity;
    if(item.quantitySource!=='manual'){
      if(!item.objectIds.length||missing.length)quantity=null;
      else if(item.quantitySource==='count')quantity=selected.length;
      else {const values=selected.map(o=>{if(item.quantitySource==='mass'){if(typeof o.mass==='number')return o.mass;const density=o.material?.density,volume=o.quantities?.netVolume;return typeof density==='number'&&typeof volume==='number'?density*volume:null;}return o.quantities?.[item.quantitySource]??null;});quantity=values.some(v=>typeof v!=='number'||!Number.isFinite(v))?null:values.reduce((sum,x)=>sum+x,0);}
    }
    if(selected.some(isQuantityReviewOnly))quantity=null;
    const adjustedQuantity=quantity===null?null:quantity*item.factor,cost=adjustedQuantity===null||item.unitRate===null?null:adjustedQuantity*item.unitRate;
    return {...item,baseQuantity:quantity,calculatedQuantity:adjustedQuantity,cost,missingObjectIds:missing,status:cost===null?'incomplete':'priced'};
  });
  const currencies=[...new Set(rows.map(r=>r.currency))],totals=currencies.map(currency=>{const selected=rows.filter(r=>r.currency===currency);return {currency,knownCost:selected.reduce((s,r)=>s+(r.cost??0),0),unpricedCount:selected.filter(r=>r.cost===null).length,complete:selected.every(r=>r.cost!==null)};});
  return {status:!rows.length?'not-configured':rows.some(r=>r.cost===null)?'incomplete':'calculated',rows,totals,assumptions:['数量乘数和综合单价均为用户明确输入。','不同币种分别合计，未应用汇率。','人工、机械及其他费用仅在对应清单行存在时计入。','不自动宣称符合任何地区清单或税费规则。']};
}

export function analyzeAssets(input,{date=new Date().toISOString().slice(0,10)}={}){
  const lifecycle=normalizeLifecycle(input);if(!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)throw new RangeError('观察日期无效');
  const rows=lifecycle.assets.map(asset=>{const completed=asset.records.filter(r=>r.status==='completed'&&r.date<=date).map(r=>r.date),lastService=[asset.lastServiceDate,...completed].filter(d=>d&&d<=date).sort().at(-1)??null,reference=lastService??(asset.commissionDate&&asset.commissionDate<=date?asset.commissionDate:null),nextService=reference&&asset.maintenanceIntervalDays!==null?dateAt(reference,asset.maintenanceIntervalDays).slice(0,10):null,daysUntil=nextService?Math.round((Date.parse(nextService+'T00:00:00Z')-Date.parse(date+'T00:00:00Z'))/DAY):null;return {...asset,lastRecordedService:lastService,nextServiceDate:nextService,daysUntilService:daysUntil,maintenanceState:nextService===null?'not-scheduled':daysUntil<0?'overdue':daysUntil===0?'due-today':'scheduled'};});
  return {status:rows.length?'calculated':'not-configured',date,assets:rows,summary:{total:rows.length,overdue:rows.filter(a=>a.maintenanceState==='overdue').length,dueToday:rows.filter(a=>a.maintenanceState==='due-today').length,notScheduled:rows.filter(a=>a.maintenanceState==='not-scheduled').length}};
}
export function analyzeLifecycle(input,objects=[],options={}){const normalized=normalizeLifecycle(input);return {inputHash:stableEngineeringHash(normalized),schedule:analyzeConstructionSchedule(normalized,{atDay:options.atDay??0}),cost:calculateCostItems(normalized,objects),assets:analyzeAssets(normalized,{date:options.date??new Date().toISOString().slice(0,10)})};}

export function exportLifecycleCSV(report){const escape=value=>'"'+String(value??'').replace(/"/g,'""')+'"',rows=[['清单 ID','名称','类别','数量','单位','单价','币种','金额','状态','关联构件']];for(const r of report.cost.rows)rows.push([r.id,r.name,r.kind,r.calculatedQuantity,r.unit,r.unitRate,r.currency,r.cost,r.status,r.objectIds.join(';')]);return '\ufeff'+rows.map(r=>r.map(escape).join(',')).join('\r\n')+'\r\n';}
