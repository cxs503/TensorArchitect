/** Selected native geometry budget revision; preserve the original construction basis. */
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {listBimObjects} from '../../dist/core/bim-model.js';
import {createConstructionContext,createConstructionPackage} from '../../dist/core/construction-workflow.js';
import {sha256,checkJSON} from '../../dist/core/production-data.js';
const need=(ok,msg)=>{if(!ok)throw new Error(msg);};
export async function buildLinkedGeometryBudget(before,after,{beforeSHA256,afterSHA256,context,createdAt}={}){
  checkJSON([before,after,context]);
  const a=normalizeBuildingProject(before),b=normalizeBuildingProject(after);
  need(a.bim&&b.bim&&a.id===b.id&&b.revision>a.revision,'Same editable project and newer revision required');
  for(const [p,pin] of [[a,beforeSHA256],[b,afterSHA256]])need(/^[a-f0-9]{64}$/.test(pin??'')&&await sha256(JSON.stringify(p))===pin,'Current model SHA256 mismatch');
  need(typeof createdAt==='string'&&Number.isFinite(Date.parse(createdAt)),'Explicit generation date required');
  need(context?.budget?.scopeDeclaredComplete===false&&context.budget.measurementMode==='raw'&&Array.isArray(context.budget.items)&&context.budget.items.length,'Explicit selected raw geometry budget required');
  const basis=createConstructionContext(a,context);
  const items=basis.budget.items;
  const maps=[a,b].map(p=>new Map(listBimObjects(p).map(o=>[o.id,o])));
  for(const row of items){
    need(row.objectIds.length&&['length','area','netVolume','count'].includes(row.quantitySource)&&row.currency===basis.budget.currency,'Explicit comparable object quantity required');
    need(row.measurementBasis&&row.scopeCode,'Measurement basis and scope code required');
    for(const oid of row.objectIds)need(maps.every(m=>m.has(oid)&&m.get(oid).phase!=='demolished'&&!m.get(oid).assembly&&m.get(oid).category!=='space')&&maps[0].get(oid).category===maps[1].get(oid).category,'Foreign or noncomparable object '+oid);
  }
  const initial=await createConstructionPackage(a,basis,{createdAt}),revised=await createConstructionPackage(b,basis,{createdAt});
  const old=initial.report.budget,newer=revised.report.budget;
  const equal=(x,y)=>JSON.stringify(x)===JSON.stringify(y);
  const near=(x,y)=>Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x-y)<=1e-8+1e-10*Math.max(Math.abs(x),Math.abs(y));
  const sum=values=>values.reduce((n,v)=>n+(v??0),0);
  need(old.currency===newer.currency&&old.rows.length===newer.rows.length,'Budget currency or row coverage mismatch');
  const rows=old.rows.map((x,i)=>{
    const y=newer.rows[i];
    need(['id','discipline','objectIds','quantitySource','unit','currency','scopeCode','measurementBasis','unitRate','factor','priceSource','priceDate'].every(k=>equal(x[k],y[k])),'Budget row identity or basis mismatch: '+x.id);
    return {id:x.id,objectIds:x.objectIds,discipline:x.discipline,quantitySource:x.quantitySource,scopeCode:x.scopeCode,unit:x.unit,beforeQuantity:x.calculatedQuantity,afterQuantity:y.calculatedQuantity,beforeCost:x.cost,afterCost:y.cost,delta:x.status==='priced'&&y.status==='priced'?y.cost-x.cost:null,beforeStatus:x.status,afterStatus:y.status,beforeReasons:x.reasons.map(r=>r.code),afterReasons:y.reasons.map(r=>r.code)};
  });
  // Preserve explicit cost-item disciplines; a native category is not a pricing rule.
  // Empty scope means not configured, not a zero-cost discipline.
  const byDiscipline=old.byDiscipline.map(x=>{
    const y=newer.byDiscipline.find(d=>d.id===x.id),selected=rows.filter(r=>r.discipline===x.id);
    need(y&&x.rowCount===selected.length&&y.rowCount===selected.length&&x.currency===old.currency&&y.currency===old.currency,'Discipline coverage mismatch: '+x.id);
    need(near(sum(selected.map(r=>r.beforeCost)),x.knownCost)&&near(sum(selected.map(r=>r.afterCost)),y.knownCost),'Discipline cost reconciliation mismatch: '+x.id);
    return {discipline:x.id,required:x.required||y.required,currency:old.currency,rowIds:selected.map(r=>r.id),objectIds:[...new Set(selected.flatMap(r=>r.objectIds))].sort(),coverageStatus:selected.length?'selected-scope':'not-configured',beforeKnownSubtotal:selected.length?x.knownCost:null,afterKnownSubtotal:selected.length?y.knownCost:null,knownSubtotalDelta:selected.length?y.knownCost-x.knownCost:null,comparableSelectedDelta:selected.length&&selected.every(r=>r.delta!==null)?sum(selected.map(r=>r.delta)):null,incompleteRowIds:selected.filter(r=>r.delta===null).map(r=>r.id),wholeDisciplineBudget:null};
  });
  need(near(sum(byDiscipline.map(d=>d.beforeKnownSubtotal)),old.knownCost)&&near(sum(byDiscipline.map(d=>d.afterKnownSubtotal)),newer.knownCost),'Discipline totals do not reconcile with selected budget');
  return {initial,revised,comparison:{projectId:a.id,beforeSHA256,afterSHA256,beforeArchiveSHA256:initial.zipSHA256,afterArchiveSHA256:revised.zipSHA256,currency:old.currency,rows,byDiscipline,knownSubtotalDelta:newer.knownCost-old.knownCost,comparableSelectedDelta:rows.every(r=>r.delta!==null)?rows.reduce((s,r)=>s+r.delta,0):null,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false}};
}
