// WP-016: opt-in cross-professional native candidate; #920 adapter required.
import {normalizeBuildingProject,buildingProjectKey} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {verifyNativeMepQuantityBudget} from '../../dist/core/plumbing/room-mep-quantity-budget.js';
import {collectNativeBudget} from './confirmed-wall-budget-replay.mjs';
const check=(ok,msg)=>{if(!ok)throw new RangeError(msg);};
export async function collectCombinedNativeBudget(raw,mepReceipt,otherPackets,options){
  const native=await verifyNativeMepQuantityBudget(raw,mepReceipt);
  const p=normalizeBuildingProject(raw.project),key=buildingProjectKey(p);
  check(options.currency===native.budgetInput.currency,'currency conflict');
  check(Array.isArray(otherPackets),'explicit other packets required');
  const inventory=new Map(native.quantityRows.map(r=>[r.objectId,r]));
  const eligible=new Map(native.budgetInput.items.map(r=>[r.objectIds[0],r]));
  // Unknown scope aliases on MEP inventory cannot safely be summed. In this
  // limited adapter even legitimate labour/insulation requires a later contract.
  for(const packet of otherPackets)for(const item of packet.items??[]){
    if(item.unitRate!=null)check(typeof item.priceSource==='string'&&item.priceSource.trim()&&item.priceDate,'unqualified rate');
    for(const id of item.objectIds??[])if(inventory.has(id)){
      const known=eligible.get(id);
      check(known&&item.scopeCode===known.scopeCode,'unresolved MEP ownership or scope');
    }
  }
  const mepPacket={sourceId:'verified-native-mep',projectId:p.id,projectRevision:p.revision,projectKey:key,items:native.budgetInput.items};
  const packets=[...otherPackets,...(mepPacket.items.length?[mepPacket]:[])];
  const report=collectNativeBudget(p,packets,options);
  // The collector preserves row-level reasons; expose excluded inventory rather
  // than interpreting missing ownership/review-only quantities as zero cost.
  return {...report,mepInventory:native.quantityRows,mepReceiptSHA256:await hashJSON(native),
    projectSHA256:native.association.projectSHA256,wholeBuildingQuantityVerified:false,
    engineeringApproved:false,readyForConstruction:false};
}
