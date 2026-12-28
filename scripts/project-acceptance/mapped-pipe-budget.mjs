/** WP-016/018: explicit mapped hydronic pipe bodies -> existing native BIM budget.
 * This is selected raw geometry only; no inferred fittings, installation or prices. */
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {calculateConstructionBudget,exportConstructionBudgetCSV} from '../../dist/core/construction-cost.js';
import {hashJSON,checkJSON} from '../../dist/core/production-data.js';
import {summarizeMappedPipeQuantities,verifyZonedSharedHydronics} from '../../dist/core/energy/zoned-shared-hydronics.js';
const need=(v,message)=>{if(!v)throw new RangeError(message);};
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-9*Math.max(1e-6,Math.abs(b));
const fields={length:['m','lengthM'],netVolume:['m3','wallVolumeM3']};

/** Reconcile an independently pinned specialist receipt. The pin must come from
 * the trusted saved result, not the received file. For full solver replay use
 * buildVerifiedMappedPipeBudget below. */
export async function prepareMappedPipeBudget(rawProject,hydronic,{expectedProjectSHA256,expectedHydronicSHA256,currency,items}={}){
  checkJSON([rawProject,hydronic,items]);
  const project=normalizeBuildingProject(rawProject),projectSHA256=await hashJSON(project),hydronicSHA256=await hashJSON(hydronic);
  need(hex(expectedProjectSHA256)&&expectedProjectSHA256===projectSHA256&&hex(expectedHydronicSHA256)&&expectedHydronicSHA256===hydronicSHA256,'Current project and hydronic receipt pins required');
  need(hydronic.schema==='tensorarchitect.zoned-shared-hydronics/1'&&hydronic.association?.projectSHA256===projectSHA256&&hydronic.association.sourceRevision===project.revision&&hex(hydronic.association.hydronicBasisSHA256),'Mixed hydronic project or revision');
  const quantity=summarizeMappedPipeQuantities(hydronic.conditions);
  need(await hashJSON(quantity)===await hashJSON(hydronic.pipeQuantity),'Mapped pipe quantity does not match condition evidence');
  need(typeof currency==='string'&&currency.trim()&&Array.isArray(items)&&items.length<=1000,'Explicit currency and selected rate rows required');
  const byId=new Map(quantity.objects.map(q=>[q.objectId,q])),elements=new Map(project.bim?.elements.map(e=>[e.id,e])??[]),selected=new Set(),ids=new Set(),conflicts=new Set(quantity.conflictingObjectIds),blocked=[],rates=[];
  for(const item of items){
    need(item&&typeof item.id==='string'&&item.id&&Array.isArray(item.objectIds)&&item.objectIds.length===1,'One explicit cost line per pipe required');
    const oid=item.objectIds[0],e=elements.get(oid);
    need(!ids.has(item.id)&&!selected.has(oid),'Duplicate pipe or cost line');ids.add(item.id);selected.add(oid);
    need(e?.category==='pipe'&&e.phase!=='demolished','Foreign or demolished pipe '+oid);
    need(Object.hasOwn(fields,item.quantitySource)&&item.unit===fields[item.quantitySource][0]&&item.currency===currency&&item.discipline==='plumbing'&&item.kind==='material'&&item.factor===1&&item.measurementBasis?.trim()&&item.scopeCode?.trim()&&(item.unitRate===null||Number.isFinite(item.unitRate)&&item.unitRate>=0),'Explicit raw straight-pipe material basis required');
    if(conflicts.has(oid)||!byId.has(oid)){blocked.push({id:item.id,objectId:oid,reason:conflicts.has(oid)?'conflicting-mapping':'unmapped-pipe',cost:null});continue;}
    const q=byId.get(oid);
    need(await hashJSON(e)===q.objectSHA256&&e.systemId===q.pipeSystemId,'Stale mapped pipe '+oid);
    // Independent analytical geometry replay, not a hydraulic design calculation.
    const g=e.geometry;
    need(g?.kind==='segment'&&g.section==='circle'&&!g.transverseBores?.length&&g.wallThickness>0&&2*g.wallThickness<g.diameter,'Unsupported mapped pipe geometry '+oid);
    const L=Math.hypot(...g.end.map((v,i)=>v-g.start[i])),D=g.diameter-2*g.wallThickness;
    need(L>0&&near(q.lengthM,L)&&near(q.outsideDiameterM,g.diameter)&&near(q.insideDiameterM,D)&&near(q.wallVolumeM3,Math.PI*(g.diameter**2-D**2)*L/4)&&near(q.externalLateralAreaM2,Math.PI*g.diameter*L),'Mapped geometry quantity mismatch '+oid);
    // Explicit rate fields only; remove any caller-supplied manual quantity or
    // foreign source key rather than letting them silently determine cost.
    need(!Object.hasOwn(item,'quantity')&&!Object.hasOwn(item,'sourceProjectKey'),'Manual quantity/source key is not accepted');
    rates.push(structuredClone(item));
  }
  const budgetContext={currency,scope:'Selected explicitly mapped straight pipe material bodies only; excludes fittings, supports, insulation and installation',scopeDeclaredComplete:false,measurementMode:'raw',items:rates};
  const budget=calculateConstructionBudget(project,budgetContext);
  const links=budget.rows.map(row=>{const q=byId.get(row.objectIds[0]);need(q&&near(row.baseQuantity,q[fields[row.quantitySource][1]]),'Native budget quantity differs from verified pipe geometry '+row.id);return {rowId:row.id,objectId:q.objectId,objectSHA256:q.objectSHA256,systemId:q.systemId,pipeSystemId:q.pipeSystemId,coilObjectId:q.coilObjectId,conditionIds:q.conditionIds,quantity:row.baseQuantity,unit:row.unit,cost:row.cost,status:row.status};});
  return {projectId:project.id,sourceRevision:project.revision,projectSHA256,hydronicSHA256,hydronicBasisSHA256:hydronic.association.hydronicBasisSHA256,budgetContext,budget,budgetCSV:exportConstructionBudgetCSV(budget),links,blocked,unselectedMappedObjectIds:quantity.objects.filter(q=>!selected.has(q.objectId)).map(q=>q.objectId),conflictingObjectIds:quantity.conflictingObjectIds,wholeNetworkQuantityComplete:false,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false};
}

/** Production entry: verify actual upstream solver/receipt then price current
 * selected native BIM objects. Never substitutes a fabricated hydraulic result. */
export async function buildVerifiedMappedPipeBudget(raw,thermalReceipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,options){
  const verified=await verifyZonedSharedHydronics(raw,thermalReceipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt);
  return prepareMappedPipeBudget(raw.pressureInput.batchInput.project,verified,options);
}
