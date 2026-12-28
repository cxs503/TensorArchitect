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
  const rows=old.rows.map((x,i)=>{const y=newer.rows[i];need(x.id===y.id,'Budget row identity mismatch');return {id:x.id,objectIds:x.objectIds,unit:x.unit,beforeQuantity:x.calculatedQuantity,afterQuantity:y.calculatedQuantity,beforeCost:x.cost,afterCost:y.cost,delta:x.status==='priced'&&y.status==='priced'?y.cost-x.cost:null,beforeStatus:x.status,afterStatus:y.status};});
  return {initial,revised,comparison:{projectId:a.id,beforeSHA256,afterSHA256,beforeArchiveSHA256:initial.zipSHA256,afterArchiveSHA256:revised.zipSHA256,currency:old.currency,rows,knownSubtotalDelta:newer.knownCost-old.knownCost,comparableSelectedDelta:rows.every(r=>r.delta!==null)?rows.reduce((s,r)=>s+r.delta,0):null,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false}};
}
