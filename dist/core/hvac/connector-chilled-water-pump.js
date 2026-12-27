/** WP-012: replay six-connector air/coil duty into a declared independent closed chilled-water pump plant. */
import {checkJSON,plain,id,text,finite,rows,hashJSON,csv} from '../production-data.js';
import {verifyRoomConditionConnectorHandoff} from './room-condition-connector-handoff.js';
import {solveParallelPumpDuty} from '../plumbing/parallel-pump-duty.js';
import {normalizeBuildingProject} from '../building-project.js';
const exact=(v,ks,l)=>{plain(v,ks,l);if(ks.some(k=>!Object.hasOwn(v,k)))throw new TypeError(l+' missing fields');};
const safe=v=>typeof v==='string'&&(/^[\s]*[=+@-]|^[\t\r\n]/.test(v))?"'"+v:v;
export async function buildConnectorChilledWaterPump(raw,receipt,basis){
 for(const x of [raw,receipt,basis])checkJSON(x);
 [raw,receipt,basis]=[raw,receipt,basis].map(x=>structuredClone(x));
 exact(basis,['projectSHA256','sourceRevision','connectorReceiptSHA256','conditions'],'chilled water basis');
 const y=await verifyRoomConditionConnectorHandoff(raw,receipt),project=normalizeBuildingProject(raw.batchInput.project),projectSHA256=await hashJSON(project),connectorReceiptSHA256=await hashJSON(y);
 if(projectSHA256!==y.association.projectSHA256||basis.projectSHA256!==projectSHA256||basis.sourceRevision!==project.revision||basis.connectorReceiptSHA256!==connectorReceiptSHA256)throw new RangeError('stale chilled water binding');
 const by=new Map(),elements=new Map(project.bim.elements.map(e=>[e.id,e]));
 for(const b of rows(basis.conditions,'chilled water conditions',50)){
  exact(b,['conditionId','fluid','plant'],'chilled water condition');const k=id(b.conditionId);
  if(by.has(k)||!y.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown chilled water condition');by.set(k,b);
 }
 const conditions=[];
 for(const c of y.conditions){
  const r=c.actualFlowM3S===null?null:c.delivery?.results,d=r?.thermalDuty,t=d?.thermal,b=by.get(c.conditionId);
  const base={conditionId:c.conditionId,requestSHA256:c.requestSHA256,coilObjectId:d?.coilObjectId??null,coilObjectSHA256:d?.coilObjectSHA256??null,coolingW:null,requiredMassFlowKgS:null,requiredFlowM3S:null,designWaterBalanceResidualW:null,waterSystemId:null,pumpResult:null,hydraulicPowerW:null,status:'blocked-coil-duty',reason:'No balanced replayed connector coil duty'};
  if(!r?.conserved||!d?.matches||!d?.balanced||!Number.isFinite(t?.coolingW)||t.coolingW<0){conditions.push(base);continue;}
  base.coolingW=t.coolingW;
  let rho,cp,dt,g;
  try{
   if(!b?.fluid)throw new RangeError('Explicit fluid and design temperature rise required');
   exact(b.fluid,['densityKgM3','cpJKgK','temperatureRiseK','gravityMS2','source'],'fluid');
   text(b.fluid.source,'fluid source');rho=finite(b.fluid.densityKgM3,'density kg/m3',500,1500);cp=finite(b.fluid.cpJKgK,'cp J/kg/K',3000,5000);dt=finite(b.fluid.temperatureRiseK,'temperature rise K',.1,40);g=finite(b.fluid.gravityMS2,'gravity m/s2',1,20);
   base.requiredMassFlowKgS=t.coolingW/(cp*dt);base.requiredFlowM3S=base.requiredMassFlowKgS/rho;base.designWaterBalanceResidualW=base.requiredMassFlowKgS*cp*dt-t.coolingW;
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;conditions.push({...base,status:'blocked-fluid',reason:e.message});continue;}
  if(t.coolingW===0){conditions.push({...base,status:'no-design-cooling-demand',reason:'No pump operation or standby assertion'});continue;}
  try{
   if(!b.plant)throw new RangeError('Explicit closed loop and pump curves required');
   exact(b.plant,['waterSystemId','coefficient','minimumHeaderHeadM','source','pumps'],'closed plant');
   const waterSystemId=id(b.plant.waterSystemId),coil=elements.get(d.coilObjectId);
   if(!coil||waterSystemId===coil.systemId||!project.bim.systems.some(s=>s.id===waterSystemId&&s.discipline==='mechanical'))throw new RangeError('separate modeled mechanical water system required');
   const links=coil.properties.filter(v=>v.set==='TensorArchitectChilledWater'&&v.name==='SystemId');
   if(await hashJSON(coil)!==d.coilObjectSHA256||links.length!==1||links[0].type!=='text'||links[0].unit||links[0].value!==waterSystemId)throw new RangeError('explicit modeled coil water system link required');
   const source=text(b.plant.source,'closed plant source'),pumps=[];
   for(const p of rows(b.plant.pumps,'modeled pumps',32)){
    exact(p,['objectSHA256','curve'],'modeled pump');const e=elements.get(p.curve?.id);
    if(!e||e.category!=='equipment'||e.phase==='demolished'||e.systemId!==waterSystemId||await hashJSON(e)!==p.objectSHA256)throw new RangeError('unknown or stale modeled pump');pumps.push(p.curve);
   }
   base.waterSystemId=waterSystemId;
   const pumpResult=solveParallelPumpDuty({basis:'fixed-speed-parallel-quadratic-ideal-check-valves',pumps,system:{staticHeadM:0,coefficient:b.plant.coefficient,source},minimumFlowM3S:base.requiredFlowM3S,minimumHeaderHeadM:b.plant.minimumHeaderHeadM,dutySource:b.fluid.source+' / '+source});
   const op=pumpResult.operatingPoint,hydraulicPowerW=op&&op.checks.balanced?rho*g*op.pumps.reduce((n,p)=>n+(p.pumpHeadM===null?0:p.pumpHeadM*p.flowM3S),0):null;
   const service=pumpResult.status==='pass-given-inputs'&&d.capacityPassed===true&&c.servicePassedRooms===c.coverage.expectedRooms&&r.connectorPressure?.allRangesCovered===true;
   conditions.push({...base,pumpResult,hydraulicPowerW,status:service?'candidate-design-duty':'requires-correction',reason:service?null:'Check flow, head, curve coverage, air service and coil capacity'});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;conditions.push({...base,status:'blocked-plant',reason:e.message});}
 }
 const association={...y.association,sourceRevision:project.revision,connectorReceiptSHA256,chilledWaterBasisSHA256:await hashJSON(basis)};
 const keys=['conditionId','requestSHA256','coilObjectId','coilObjectSHA256','waterSystemId','status','coolingW','requiredMassFlowKgS','requiredFlowM3S','designWaterBalanceResidualW','operatingFlowM3S','headerHeadM','hydraulicPowerW','reason'];
 const prefix=['projectSHA256','sourceRevision','connectorReceiptSHA256','chilledWaterBasisSHA256'];
 const table=csv([[...prefix,...keys],...conditions.map(c=>[...prefix.map(k=>association[k]),...keys.map(k=>({...c,operatingFlowM3S:c.pumpResult?.operatingPoint?.totalFlowM3S,headerHeadM:c.pumpResult?.operatingPoint?.headerHeadM})[k])].map(safe))]);
 return {schema:'tensorarchitect.connector-chilled-water-pump/1',association,conditions,table:{rowCount:conditions.length,csv:table},engineeringApproved:false,readyForConstruction:false,limitations:['Independent closed loop equivalent loss curve and constant properties; design flow from ideal coil duty, not actual water-side heat transfer. Excess flow does not prove temperature control. No shared plant, pipe routing, NPSH, pump electrical input, standby or annual energy. Coil water-system association is authored metadata, not installed port connectivity. Pump role and curve are declared, not independently certified. Missing condition is not zero demand.']};
}
export async function verifyConnectorChilledWaterPump(raw,receipt,basis,result){
 checkJSON(result);result=structuredClone(result);const current=await buildConnectorChilledWaterPump(raw,receipt,basis);
 if(await hashJSON(current)!==await hashJSON(result))throw new RangeError('stale or altered chilled water pump result');return current;
}
