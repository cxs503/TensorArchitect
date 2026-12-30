/** WP-014: conditional normal-mode UPS AC demand from verified room network coverage. */
import {verifyRoomNetworkCoverage} from '../intelligent/room-network-coverage.js';
import {normalizeBuildingProject} from '../building-project.js';
import {runMepSystemDesignTool} from '../mep-system-design.js';
import {checkJSON,plain,id,text,finite,hashJSON,csv,clone} from '../production-data.js';

export async function buildRoomNetworkUpsCircuitHandoff(raw){
 checkJSON(raw);plain(raw,['networkInput','networkReceipt','distributionInput','distributionProjectSHA256','backgroundSource','binding'],'UPS circuit input');
 const x=clone(raw),network=await verifyRoomNetworkCoverage(x.networkInput,x.networkReceipt),p=normalizeBuildingProject(x.networkInput.project);
 if(x.distributionProjectSHA256!==network.association.projectSHA256)throw new RangeError('mixed network and distribution project versions');
 const backgroundSource=text(x.backgroundSource,'background loads exclude all UPS output loads and UPS AC input');
 const b=plain(x.binding,['upsEquipmentId','circuitId','loadId','incrementalAcEfficiency','noLoadAcW','chargingAcW','source'],'UPS binding');
 const canonical=v=>{if(id(v)!==v)throw new RangeError('noncanonical UPS binding ID');return v;};
 const upsId=canonical(b.upsEquipmentId),circuitId=canonical(b.circuitId),loadId=canonical(b.loadId),source=text(b.source,'UPS AC operating condition source');
 const efficiency=finite(b.incrementalAcEfficiency,'incremental AC efficiency',Number.MIN_VALUE,1),idle=finite(b.noLoadAcW,'no-load AC W',0),charge=finite(b.chargingAcW,'charging AC W',0);
 const downstream=new Set([...x.networkInput.networkInput.switches,...x.networkInput.networkInput.devices].map(o=>o.id));
 const equipment=p.bim.elements.find(o=>o.id===upsId),assignment=p.bim.assignments.find(a=>a.objectId===upsId);
 if(!equipment||equipment.category!=='equipment'||(assignment?.phase??equipment.phase)==='demolished'||downstream.has(upsId)||equipment.systemId===network.association.systemId||!p.bim.systems.some(s=>s.id===equipment.systemId&&s.discipline==='electrical'))throw new RangeError('missing distinct live electrical UPS equipment');
 const input=x.distributionInput;
 runMepSystemDesignTool('electrical.distribution-tree',input);
 const slots=input.circuits.flatMap(c=>c.loads.map(l=>({c,l}))),matches=slots.filter(s=>canonical(s.l.id)===loadId);
 if(matches.length!==1||matches[0].c.id!==circuitId||matches[0].l.installedRealPowerW!==0||matches[0].l.coincidentFactor!==1||downstream.has(loadId))throw new RangeError('unique dedicated zero load slot with unity coincidence required');
 if(slots.some(s=>s!==matches[0]&&(downstream.has(s.l.id)||s.l.id===upsId)))throw new RangeError('duplicate downstream or UPS background load ID');
 const association={projectId:p.id,projectSHA256:network.association.projectSHA256,inputSHA256:await hashJSON(x),networkReceiptSHA256:await hashJSON(network),upsEquipmentId:upsId,levelId:equipment.levelId,circuitId,loadId,source,loadSource:matches[0].l.source,backgroundSource};
 let duty=null,distribution=null;
 // Capacity failures do not erase a fully mapped, independently calculable normal AC duty.
 // They remain correction-required diagnostics; missing equipment/room mappings still block.
 if(network.declaredCoverageComplete){
  const outputW=network.network.results.ups.loadPowerW,conversionLossW=outputW/efficiency-outputW,inputW=outputW+conversionLossW+idle+charge;
  finite(inputW,'UPS AC input W',0,1e12);
  const l=matches[0].l;l.installedRealPowerW=inputW;
  distribution=runMepSystemDesignTool('electrical.distribution-tree',input);
  duty={outputW,conversionLossW,noLoadAcW:idle,chargingAcW:charge,inputW,inputPowerFactor:l.powerFactor,inputVA:inputW/l.powerFactor};
 }
 const networkCapacityStatus=network.network.status;
 const distributionCalculationScope=!duty?'blocked-network-coverage':network.conditionalChecksPassed?'mapped-declared-network':'declared-input-diagnostic-only';
 const status=!duty?'blocked-network-coverage':network.conditionalChecksPassed&&distribution.status==='calculated'?'calculated-given-inputs':'requires-correction';
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 const content=csv([['projectSHA256','inputSHA256','upsEquipmentId','levelId','circuitId','loadId','status','outputW','conversionLossW','noLoadAcW','chargingAcW','inputW','inputPowerFactor','inputVA','source','loadSource','backgroundSource','networkCapacityStatus','distributionCalculationScope'],[association.projectSHA256,association.inputSHA256,upsId,equipment.levelId,circuitId,loadId,status,duty?.outputW,duty?.conversionLossW,duty?.noLoadAcW,duty?.chargingAcW,duty?.inputW,duty?.inputPowerFactor,duty?.inputVA,safe(source),safe(association.loadSource),safe(backgroundSource),networkCapacityStatus,distributionCalculationScope]]);
 return {schema:'tensorarchitect.room-network-ups-circuit-handoff/1',association,status,duty,distribution,networkCapacityStatus,distributionCalculationScope,conditionalChecksPassed:status==='calculated-given-inputs',wholeBuildingElectricalVerified:false,engineeringApproved:false,readyForConstruction:false,files:[{name:'room-network-ups-circuit.csv',mime:'text/csv',content}],limitations:['Explicit simultaneous normal AC mode: incremental conversion efficiency excludes fixed idle and charging AC input; do not substitute total efficiency or battery inverter efficiency. A complete mapping with a failed network capacity check yields a declared-input diagnostic only; neither the nested distribution status nor a numeric duty implies approval. Declared background disjointness is not independently verified. One live UPS equipment reference and one dedicated load slot, not installed connections. Existing balanced distribution approximation and supplied protection data; no charging transient, harmonic or fault calculation, manufacturer validation or approval.']};
}
export async function verifyRoomNetworkUpsCircuitHandoff(raw,receipt){checkJSON(receipt);const current=await buildRoomNetworkUpsCircuitHandoff(raw);if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered UPS circuit receipt');return current;}
