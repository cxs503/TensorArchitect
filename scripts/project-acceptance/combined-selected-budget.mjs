/** Reconcile selected native budget and current specialist straight-pipe receipt.
 * No implied scope equivalence: caller explicitly selects one-to-one replacements. */
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {normalizeConstructionBudget,calculateConstructionBudget,exportConstructionBudgetCSV} from '../../dist/core/construction-cost.js';
import {hashJSON,checkJSON} from '../../dist/core/production-data.js';
import {prepareMappedPipeBudget,buildVerifiedMappedPipeBudget} from './mapped-pipe-budget.mjs';
const need=(ok,msg)=>{if(!ok)throw new RangeError(msg);};
const one=(r,id)=>r.objectIds?.length===1&&r.objectIds[0]===id&&r.kind==='material'&&r.discipline==='plumbing';
async function combine(project,mapped,geometry,{expectedGeometrySHA256,replacements}={}){
  checkJSON([geometry,replacements]);
  const geometrySHA256=await hashJSON(geometry);
  need(expectedGeometrySHA256===geometrySHA256,'Current geometry budget pin required');
  need(geometry?.scopeDeclaredComplete===false&&geometry.measurementMode==='raw'&&geometry.currency===mapped.budgetContext.currency&&Array.isArray(geometry.items),'Comparable selected native budget required');
  need(Array.isArray(replacements)&&replacements.length<=1000,'Explicit replacement selection required');
  const basis=normalizeConstructionBudget(geometry,project);
  const items=basis.items,chosen=mapped.budgetContext.items,blocked=mapped.blocked;
  const base=new Map(items.map(r=>[r.id,r])),special=new Map([...mapped.links.map(r=>[r.rowId,r.objectId]),...blocked.map(r=>[r.id,r.objectId])]);
  need(base.size===items.length&&special.size===chosen.length+blocked.length,'Duplicate budget identity');
  const removed=new Set(),used=new Set();
  for(const pair of replacements){
    const r=base.get(pair.geometryRowId),id=special.get(pair.mappedRowId);
    need(typeof pair.source==='string'&&pair.source.trim()&&r&&id&&one(r,id)&&!removed.has(r.id)&&!used.has(pair.mappedRowId),'Invalid explicit one-to-one material replacement');
    removed.add(r.id);used.add(pair.mappedRowId);
  }
  const kept=items.filter(r=>!removed.has(r.id)),selected=new Set(special.values());
  for(const r of kept){
    need(!special.has(r.id),'Duplicate combined row ID');
    need(!r.objectIds?.some(id=>selected.has(id))||r.kind!=='material','Overlapping material scope requires explicit replacement');
  }
  const budgetContext={...basis,scope:'Combined selected native geometry and mapped straight-pipe material; not whole-project coverage',items:[...kept,...chosen]};
  const budget=calculateConstructionBudget(project,budgetContext);
  const byId=new Map(budget.rows.map(r=>[r.id,r]));
  for(const r of mapped.links){const row=byId.get(r.rowId);need(row&&row.baseQuantity===r.quantity&&row.cost===r.cost,'Specialist quantity or price drift');}
  const original=calculateConstructionBudget(project,geometry);
  for(const r of original.rows.filter(r=>!removed.has(r.id))){const row=byId.get(r.id);need(row&&row.baseQuantity===r.baseQuantity&&row.cost===r.cost&&row.status===r.status,'Unrelated native row drift');}
  return {projectId:mapped.projectId,sourceRevision:mapped.sourceRevision,projectSHA256:mapped.projectSHA256,hydronicSHA256:mapped.hydronicSHA256,geometrySHA256,budgetContext,budget,budgetCSV:exportConstructionBudgetCSV(budget),replacements:structuredClone(replacements),blocked:structuredClone(blocked),unselectedMappedObjectIds:mapped.unselectedMappedObjectIds,conflictingObjectIds:mapped.conflictingObjectIds,mappedLinks:mapped.links,knownSubtotal:budget.knownCost,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false};
}
/** Trusted current specialist receipt path. For upstream full solver replay use the next entry. */
export async function combineSelectedBudgets(raw,hydronic,geometry,options){
  const project=normalizeBuildingProject(raw),mapped=await prepareMappedPipeBudget(project,hydronic,options);
  return combine(project,mapped,geometry,options);
}
export async function combineVerifiedSelectedBudgets(raw,thermalReceipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,geometry,options){
  const mapped=await buildVerifiedMappedPipeBudget(raw,thermalReceipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,options);
  return combine(normalizeBuildingProject(raw.pressureInput.batchInput.project),mapped,geometry,options);
}
