// WP-016: opt-in cross-professional native candidate; #920 adapter required.
import {normalizeBuildingProject,buildingProjectKey} from '../../dist/core/building-project.js';
import {hashJSON,checkJSON} from '../../dist/core/production-data.js';
import {verifyNativeMepQuantityBudget,reconcileNativeMepMappedPipeBudget} from '../../dist/core/plumbing/room-mep-quantity-budget.js';
import {collectNativeBudget} from './confirmed-wall-budget-replay.mjs';
const check=(ok,msg)=>{if(!ok)throw new RangeError(msg);};
export async function collectCombinedNativeBudget(raw,mepReceipt,otherPackets,options,mappedRequest=null){
  for(const input of [raw,mepReceipt,otherPackets,options,mappedRequest])checkJSON(input);
  [raw,mepReceipt,otherPackets,options,mappedRequest]=structuredClone([raw,mepReceipt,otherPackets,options,mappedRequest]);
  const native=await verifyNativeMepQuantityBudget(raw,mepReceipt);
  const reconciliation=mappedRequest===null?null:await reconcileNativeMepMappedPipeBudget(raw,native,mappedRequest);
  const budgetInput=reconciliation?.budgetInput??native.budgetInput;
  const p=normalizeBuildingProject(raw.project),key=buildingProjectKey(p);
  check(options.currency===budgetInput.currency,'currency conflict');
  check(Array.isArray(otherPackets),'explicit other packets required');
  const sourceBindingVersion=options.sourceBindingVersion??1;
  check([1,2].includes(sourceBindingVersion),'unsupported source binding version');
  const externalPacketEvidence=[];
  if(sourceBindingVersion===2){
    const full=await hashJSON(p);
    check(full===native.association.projectSHA256,'native full project SHA mismatch');
    for(const packet of otherPackets){
      check(packet.projectSHA256===full,'external packet full project SHA mismatch');
      check(typeof packet.sourceEvidence==='string'&&packet.sourceEvidence.trim(),'external packet source evidence required');
      check(Array.isArray(packet.items),'explicit packet items required');
      externalPacketEvidence.push({sourceId:packet.sourceId,projectSHA256:full,packetSHA256:await hashJSON(packet),sourceEvidence:packet.sourceEvidence,
        priceEvidence:packet.items.map(r=>({rowId:r.id,unitRate:r.unitRate??null,priceSource:r.priceSource??null,priceDate:r.priceDate??null}))});
    }
  }
  const inventory=new Map(native.quantityRows.map(r=>[r.objectId,r]));
  const eligible=new Map(budgetInput.items.map(r=>[r.objectIds[0],r]));
  // Mapped and native pipe bodies have already been reconciled by #920.
  // Never allow a blocked or review-only native object back through a third packet.
  for(const packet of otherPackets)for(const item of packet.items??[]){
    if(item.unitRate!=null)check(typeof item.priceSource==='string'&&item.priceSource.trim()&&item.priceDate,'unqualified rate');
    for(const id of item.objectIds??[])if(inventory.has(id)){
      const known=eligible.get(id);
      check(known&&item.scopeCode===known.scopeCode&&item.kind===known.kind,'unresolved MEP ownership or scope');
    }
  }
  const mepPacket={sourceId:'verified-native-mep',projectId:p.id,projectRevision:p.revision,projectKey:key,items:budgetInput.items};
  const packets=[...otherPackets,...(mepPacket.items.length?[mepPacket]:[])];
  const report=collectNativeBudget(p,packets,options);
  return {...report,mepInventory:native.quantityRows,mepReceiptSHA256:await hashJSON(native),
    ...(sourceBindingVersion===2?{sourceBindingVersion,externalPacketEvidence}:{}),
    ...(reconciliation?{mappedPipeReconciliation:reconciliation}:{}),
    projectSHA256:native.association.projectSHA256,wholeBuildingQuantityVerified:false,
    engineeringApproved:false,readyForConstruction:false};
}
