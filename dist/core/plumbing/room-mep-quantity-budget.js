/** WP-013/014: source-bound native MEP quantity/budget adapter, not a new pricing engine. */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {isQuantityReviewOnly} from '../bim-schema.js';
import {calculateConstructionBudget} from '../construction-cost.js';
import {checkJSON,plain,clone,id,text,rows,finite,hashJSON,canonicalJSON,csv} from '../production-data.js';
const categories=['pipe','duct','cabletray','equipment'];
const disciplines=['hvac','plumbing','fire','electrical','low-voltage'];
const allowed={pipe:['hvac','plumbing','fire'],duct:['hvac','fire'],cabletray:['electrical','low-voltage','fire'],equipment:disciplines};
const safe=v=>typeof v==='string'&&/^\s*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
export async function buildNativeMepQuantityBudget(raw){
 checkJSON(raw);const x=clone(raw);plain(x,['project','expectedProjectSHA256','conditions'],'native MEP budget input');
 const p=normalizeBuildingProject(x.project),projectSHA256=await hashJSON(p),sourceProjectKey=buildingProjectKey(p);
 if(!p.bim)throw new RangeError('native BIM required');
 if(projectSHA256!==x.expectedProjectSHA256)throw new RangeError('stale project');
 const objects=listBimObjects(p).filter(o=>o.source==='bim'&&categories.includes(o.category)),byId=new Map(objects.map(o=>[o.id,o]));
 const bindings=new Map(),conditionIds=new Set();
 for(const c of rows(x.conditions,'conditions',100)){
  plain(c,['conditionId','items'],'condition');const conditionId=id(c.conditionId);
  if(conditionIds.has(conditionId))throw new RangeError('duplicate condition');conditionIds.add(conditionId);
  const seen=new Set();
  for(const a of rows(c.items,'quantity bindings',1000)){
   plain(a,['objectId','discipline','ownershipSource','measurementBasis','unitRate','priceSource','priceDate','equipmentTypePin'],'quantity binding');
   const objectId=id(a.objectId),o=byId.get(objectId);
   if(!o||seen.has(objectId))throw new RangeError('foreign or duplicate condition object');seen.add(objectId);
   if(!allowed[o.category].includes(a.discipline))throw new RangeError('incompatible discipline');
   const b={objectId,discipline:a.discipline,ownershipSource:text(a.ownershipSource,'ownership source'),measurementBasis:text(a.measurementBasis,'measurement basis',4000),unitRate:a.unitRate==null?null:finite(a.unitRate,'unit rate',0,1e12),priceSource:text(a.priceSource??'','price source',2000,true),priceDate:a.priceDate??null};
   if(b.priceDate!==null&&(typeof b.priceDate!=='string'||!/^\d{4}-\d\d-\d\d$/.test(b.priceDate)||!Number.isFinite(Date.parse(b.priceDate+'T00:00:00Z'))||new Date(b.priceDate+'T00:00:00Z').toISOString().slice(0,10)!==b.priceDate))throw new RangeError('invalid price date');
   if(Object.hasOwn(a,'equipmentTypePin')){
    if(o.category!=='equipment')throw new RangeError('equipment type pin requires equipment');
    const pin=plain(a.equipmentTypePin,['typeId','typeSHA256'],'equipment type pin');
    if(typeof pin.typeSHA256!=='string'||!/^[a-f0-9]{64}$/.test(pin.typeSHA256))throw new RangeError('invalid equipment type digest');
    b.equipmentTypePin={typeId:id(pin.typeId),typeSHA256:pin.typeSHA256};
   }
   const prior=bindings.get(objectId);
   if(prior&&canonicalJSON(prior.binding)!==canonicalJSON(b))throw new RangeError('conflicting ownership or rate for physical object');
   if(prior)prior.conditionIds.push(conditionId);else bindings.set(objectId,{binding:b,conditionIds:[conditionId]});
  }
 }
 const inventory=[],items=[],typeDigests=new Map();
 for(const o of objects){
  const ref=bindings.get(o.id),b=ref?.binding,quantitySource=o.category==='equipment'?'count':'length',unit=quantitySource==='count'?'ea':'m';
  const issues=[];let quantity=null;
  if(o.phase!=='new')issues.push('non-new-phase');
  if(isQuantityReviewOnly(o))issues.push('review-only-object');
  if(quantitySource==='length'&&(o.geometry?.kind!=='segment'||!Number.isFinite(o.quantities.length)||o.quantities.length<=0))issues.push('unsupported-route-geometry');
  if(!issues.length)quantity=quantitySource==='count'?1:o.quantities.length;
  if(!b)issues.push('missing-ownership');
  if(b&&(b.unitRate===null||!b.priceSource||!b.priceDate))issues.push('missing-qualified-rate');
  let equipmentTypeReview=null;
  if(b?.equipmentTypePin){
   const type=p.bim.types.find(t=>t.id===o.typeId);
   if(type&&!typeDigests.has(type.id))typeDigests.set(type.id,await hashJSON(type));
   const currentTypeId=type?.id??null,currentTypeSHA256=type?typeDigests.get(type.id):null;
   const status=currentTypeId===b.equipmentTypePin.typeId&&currentTypeSHA256===b.equipmentTypePin.typeSHA256?'matched':'stale';
   equipmentTypeReview={status,quotedTypeId:b.equipmentTypePin.typeId,quotedTypeSHA256:b.equipmentTypePin.typeSHA256,currentTypeId,currentTypeSHA256};
   if(status==='stale')issues.push('stale-equipment-type-quote');
  }
  if(quantity!==null&&b)items.push({id:o.id,name:o.name,objectIds:[o.id],unit,quantitySource,quantity:null,unitRate:issues.includes('missing-qualified-rate')||equipmentTypeReview?.status==='stale'?null:b.unitRate,currency:p.bim.settings.currency,kind:'material',factor:1,discipline:b.discipline,priceSource:equipmentTypeReview?.status==='stale'?'':b.priceSource,priceDate:equipmentTypeReview?.status==='stale'?null:b.priceDate,measurementBasis:b.measurementBasis,scopeCode:o.category==='pipe'?'mapped-pipe-body':'native-mep-object',sourceProjectKey});
  inventory.push({objectId:o.id,category:o.category,levelId:o.levelId,buildingId:o.buildingId,systemId:o.systemId,phase:o.phase,discipline:b?.discipline??null,ownershipSource:b?.ownershipSource??null,conditionIds:ref?.conditionIds??[],quantitySource,unit,quantity,issues,...(equipmentTypeReview?{equipmentTypeReview}:{})});
 }
 // Scope is deliberately incomplete: this adapter does not count fittings, wires,
 // labour, measures or systems absent from the native model. No total budget claim.
 const budgetInput={currency:p.bim.settings.currency,scope:'Native new MEP objects only; candidate scope',scopeDeclaredComplete:false,sourceProjectKey,items};
 const budget=calculateConstructionBudget(p,budgetInput),byCost=new Map(budget.rows.map(r=>[r.id,r]));
 const quantityRows=inventory.map(r=>({...r,unitRate:byCost.get(r.objectId)?.unitRate??null,cost:byCost.get(r.objectId)?.cost??null}));
 const association={projectSHA256,inputSHA256:await hashJSON(x),sourceProjectKey,sourceRevision:p.revision};
 const keys=['objectId','category','levelId','buildingId','systemId','phase','discipline','ownershipSource','conditionIds','quantitySource','unit','quantity','unitRate','cost','issues'];
 const typeKeys=['status','quotedTypeId','quotedTypeSHA256','currentTypeId','currentTypeSHA256'],hasTypeReview=quantityRows.some(r=>r.equipmentTypeReview);
 const quantityCSV=csv([['projectSHA256','sourceRevision',...keys,...(hasTypeReview?['equipmentTypeStatus',...typeKeys.slice(1)]:[])],...quantityRows.map(r=>[projectSHA256,p.revision,...keys.map(k=>safe(Array.isArray(r[k])?r[k].join(';'):r[k])),...(hasTypeReview?typeKeys.map(k=>safe(r.equipmentTypeReview?.[k])):[])])]);
 return {schema:'tensorarchitect.native-mep-quantity-budget/1',association,quantityRows,budgetInput,budget,quantityCSV,wholeBuildingQuantityVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Native new pipe/duct/cabletray centreline length and equipment count only; no fittings, supports, insulation, cable conductors, taxes, labour or statutory measurement. Explicit ownership and qualified supplied rate required; no inferred prices. Do not combine duplicate object rows with another budget.']};
}
export async function verifyNativeMepQuantityBudget(raw,receipt){
 checkJSON(receipt);receipt=clone(receipt);const expected=await buildNativeMepQuantityBudget(raw);
 if(await hashJSON(expected)!==await hashJSON(receipt))throw new RangeError('stale or altered native MEP budget');
 return expected;
}

/** Reconcile only replayed mapped pipe material against the native candidate.
 * Both paths must agree; source evidence is retained, never sum both budgets. */
export async function reconcileNativeMepMappedPipeBudget(raw,receipt,request){
 // Capture caller-owned JSON before any asynchronous replay or hash.
 checkJSON(raw);checkJSON(receipt);checkJSON(request);
 raw=clone(raw);receipt=clone(receipt);request=clone(request);
 const native=await verifyNativeMepQuantityBudget(raw,receipt);
 const {runMappedPipeProductionTool,MAPPED_PIPE_TOOL}=await import('../project-delivery/mapped-pipe-stage.js');
 const mapped=await runMappedPipeProductionTool(MAPPED_PIPE_TOOL,{project:raw.project,request});
 const {binding,lines}=mapped.results;
 if(binding.projectSHA256!==native.association.projectSHA256||binding.sourceRevision!==native.association.sourceRevision||binding.currency!==native.budgetInput.currency)throw new RangeError('mapped pipe source or currency conflict');
 const inventory=new Map(native.quantityRows.map(r=>[r.objectId,r])),items=new Map(native.budgetInput.items.map(r=>[r.id,r])),costs=new Map(native.budget.rows.map(r=>[r.id,r]));
 const seen=new Set(),reconciled=[],blocked=[];
 for(const line of lines){
  const objectId=line.objectId,r=inventory.get(objectId),item=items.get(objectId),cost=costs.get(objectId);
  if(seen.has(objectId)||r?.category!=='pipe')throw new RangeError('foreign or duplicate mapped pipe');seen.add(objectId);
  if(!item||line.quantityM===null){items.delete(objectId);blocked.push({objectId,reason:'missing native ownership or eligible replayed quantity',nativeQuantity:r.quantity,mappedQuantity:line.quantityM});continue;}
  if(item.discipline!==mapped.discipline||item.scopeCode!=='mapped-pipe-body'||item.kind!=='material'||item.unit!=='m'||item.quantitySource!=='length'||item.factor!==1)throw new RangeError('conflicting mapped pipe ownership or scope');
  if(Math.abs(r.quantity-line.quantityM)>1e-9*Math.max(1,r.quantity)||item.unitRate!==line.unitRate||item.priceSource!==line.priceSource||item.priceDate!==line.priceDate||cost.cost!==line.amount)throw new RangeError('conflicting mapped pipe quantity or rate');
  reconciled.push({objectId,scopeCode:item.scopeCode,ownershipSource:r.ownershipSource,nativeMeasurementBasis:item.measurementBasis,mappedObjectSHA256:line.objectSHA256,quantityM:line.quantityM,amount:line.amount});
 }
 const budgetInput={...native.budgetInput,items:[...items.values()]};
 return {schema:'tensorarchitect.native-mep-mapped-pipe-reconciliation/1',association:native.association,nativeReceiptSHA256:await hashJSON(native),mappedRequestSHA256:await hashJSON(request),mappedResultSHA256:await hashJSON(mapped),reconciled,blocked,budgetInput,budget:calculateConstructionBudget(raw.project,budgetInput),wholeBuildingQuantityVerified:false,engineeringApproved:false,readyForConstruction:false};
}
