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

/** Conditional electrical demand at the replayed fixed-speed operating point.
 * Alternative design conditions are never added together. No inferred standby or motor efficiency. */
export async function buildConnectorChilledWaterPumpElectric(raw,receipt,basis,pumpReceipt,electricBasis){
 for(const x of [raw,receipt,basis,pumpReceipt,electricBasis])checkJSON(x);
 [raw,receipt,basis,pumpReceipt,electricBasis]=[raw,receipt,basis,pumpReceipt,electricBasis].map(x=>structuredClone(x));
 exact(electricBasis,['projectSHA256','sourceRevision','pumpReceiptSHA256','conditions'],'pump electric basis');
 const y=await verifyConnectorChilledWaterPump(raw,receipt,basis,pumpReceipt),pumpReceiptSHA256=await hashJSON(y);
 if(electricBasis.projectSHA256!==y.association.projectSHA256||electricBasis.sourceRevision!==y.association.sourceRevision||electricBasis.pumpReceiptSHA256!==pumpReceiptSHA256)throw new RangeError('stale pump electric binding');
 const bindings=new Map(),plants=new Map(basis.conditions.map(c=>[c.conditionId,c.plant]));
 for(const b of rows(electricBasis.conditions,'pump electric conditions',50)){
  exact(b,['conditionId','durationS','durationSource','pumps'],'pump electric condition');const k=id(b.conditionId);
  if(bindings.has(k)||!y.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown electric condition');
  const allowed=new Set((Array.isArray(plants.get(k)?.pumps)?plants.get(k).pumps:[]).map(p=>p.curve?.id));const by=new Map();
  for(const p of rows(b.pumps,'electric pump rows',32)){
   const key=id(p.pumpId);if(by.has(key)||!allowed.has(key))throw new RangeError('duplicate or unknown electric pump');by.set(key,p);
  }
  bindings.set(k,{...b,by});
 }
 const conditions=[],close=(a,b)=>Math.abs(a-b)<=1e-9*Math.max(1e-9,Math.abs(a),Math.abs(b));
 for(const c of y.conditions){
  const b=bindings.get(c.conditionId),op=c.pumpResult?.operatingPoint,plant=plants.get(c.conditionId),fluid=basis.conditions.find(v=>v.conditionId===c.conditionId)?.fluid;
  const base={conditionId:c.conditionId,requestSHA256:c.requestSHA256,waterSystemId:c.waterSystemId,pumpDutyStatus:c.status,durationS:null,durationIssue:null,pumps:[],knownElectricW:null,completeElectricW:null,knownElectricWh:null,completeElectricWh:null,completeLossW:null,electricBalanceResidualW:null,status:'blocked-hydraulic-duty'};
  if(!op?.checks.balanced||c.hydraulicPowerW===null){conditions.push(base);continue;}
  try{if(!b||b.durationS===null)throw new RangeError('explicit condition duration required for energy');base.durationS=finite(b.durationS,'duration seconds',1,31622400);text(b.durationSource,'duration source');}catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;base.durationS=null;base.durationIssue=e.message;}
  for(const p of op.pumps){
   const original=plant.pumps.find(v=>v.curve.id===p.id),e=b?.by.get(p.id),hydraulicW=fluid.densityKgM3*fluid.gravityMS2*p.flowM3S*(p.pumpHeadM??0);
   const row={pumpId:p.id,objectSHA256:original.objectSHA256,hydraulicState:p.state,flowM3S:p.flowM3S,pumpHeadM:p.pumpHeadM,hydraulicW,electricW:null,electricWh:null,lossW:null,availableElectricW:null,source:null,status:'blocked-electric-input',reason:null};
   try{
    if(!e)throw new RangeError('explicit pump electrical evidence required');
    exact(e,['pumpId','objectSHA256','mode','flowM3S','headM','wireToWaterEfficiency','auxiliaryW','availableElectricW','source'],'pump electrical evidence');
    if(e.objectSHA256!==original.objectSHA256)throw new RangeError('stale electric pump identity');
    const source=text(e.source,'electrical source'),aux=finite(e.auxiliaryW,'separate auxiliary W',0,1e8),available=finite(e.availableElectricW,'available electric W',0,1e10);
    let electricW;
    if(p.state==='conducting'){
     if(e.mode!=='conducting'||!close(finite(e.flowM3S,'flow m3/s',0,100),p.flowM3S)||!close(finite(e.headM,'head m',0,1e4),p.pumpHeadM))throw new RangeError('electrical efficiency must match actual operating point');
     electricW=hydraulicW/finite(e.wireToWaterEfficiency,'wire to water efficiency',1e-6,1)+aux;
    }else if(p.state==='disabled'){
     if(e.mode!=='disabled-standby'||e.flowM3S!==0||e.headM!==null||e.wireToWaterEfficiency!==null)throw new RangeError('explicit disabled standby evidence required');electricW=aux;
    }else throw new RangeError('enabled nonconducting or below-range electric duty not characterized');
    row.electricW=electricW;row.lossW=electricW-hydraulicW;row.electricWh=base.durationS===null?null:electricW*base.durationS/3600;row.availableElectricW=available;row.source=source;row.status=electricW>available?'electric-capacity-limited':close(electricW,available)&&electricW>0?'requires-review':'calculated';
   }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;row.reason=e.message;}
   base.pumps.push(row);
  }
  const known=base.pumps.filter(p=>p.electricW!==null),complete=known.length===base.pumps.length&&known.length>0,sum=k=>known.reduce((n,p)=>n+p[k],0);
  if(known.length){base.knownElectricW=sum('electricW');if(base.durationS!==null)base.knownElectricWh=sum('electricWh');}
  if(complete){base.completeElectricW=base.knownElectricW;base.completeElectricWh=base.knownElectricWh;base.completeLossW=sum('lossW');base.electricBalanceResidualW=base.completeElectricW-c.hydraulicPowerW-base.completeLossW;}
  base.status=!complete?'blocked-electric-input':!close(base.electricBalanceResidualW,0)&&Math.abs(base.electricBalanceResidualW)>1e-9*Math.max(1,base.completeElectricW)?'numerical-failure':c.status!=='candidate-design-duty'||known.some(p=>p.status==='electric-capacity-limited')?'requires-correction':known.some(p=>p.status==='requires-review')?'requires-review':base.durationS===null?'power-only':'candidate-electric-duty';
  conditions.push(base);
 }
 const association={...y.association,pumpReceiptSHA256,electricBasisSHA256:await hashJSON(electricBasis)},prefix=['projectSHA256','sourceRevision','pumpReceiptSHA256','electricBasisSHA256'];
 const keys=['conditionId','waterSystemId','pumpDutyStatus','durationS','knownElectricW','completeElectricW','knownElectricWh','completeElectricWh','completeLossW','electricBalanceResidualW','status','durationIssue'];
 const pumpKeys=['pumpId','objectSHA256','hydraulicState','flowM3S','pumpHeadM','hydraulicW','electricW','electricWh','lossW','availableElectricW','status','reason','source'];
 const summaryCSV=csv([[...prefix,...keys],...conditions.map(c=>[...prefix.map(k=>association[k]),...keys.map(k=>c[k])].map(safe))]);
 const pumpCSV=csv([[...prefix,'conditionId',...pumpKeys],...conditions.flatMap(c=>c.pumps.map(p=>[...prefix.map(k=>association[k]),c.conditionId,...pumpKeys.map(k=>p[k])].map(safe)))]);
 return {schema:'tensorarchitect.connector-chilled-water-pump-electric/1',association,conditions,summaryCSV,pumpCSV,engineeringApproved:false,readyForConstruction:false,limitations:['Conditional steady electrical demand at sourced actual operating point; wire-to-water efficiency excludes separately declared auxiliary. Duration is explicit, not an operating schedule; alternative conditions must not be summed. No energized shutoff electrical estimate, no shared plant, motor start, circuit protection, actual control feedback or annual energy.']};
}
export async function verifyConnectorChilledWaterPumpElectric(raw,receipt,basis,pumpReceipt,electricBasis,result){
 checkJSON(result);result=structuredClone(result);const current=await buildConnectorChilledWaterPumpElectric(raw,receipt,basis,pumpReceipt,electricBasis);
 if(await hashJSON(current)!==await hashJSON(result))throw new RangeError('stale or altered pump electric result');return current;
}

/** WP-012/014: post replayed pump electrical demand into an explicit coincident distribution tree. */
import {runMepSystemDesignTool} from '../mep-system-design.js';
export async function buildConnectorPumpDistribution(raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,distributionBasis){
 for(const x of [raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,distributionBasis])checkJSON(x);
 [raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,distributionBasis]=[raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,distributionBasis].map(x=>structuredClone(x));
 exact(distributionBasis,['projectSHA256','sourceRevision','electricReceiptSHA256','conditions'],'pump distribution basis');
 const y=await verifyConnectorChilledWaterPumpElectric(raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt),electricReceiptSHA256=await hashJSON(y);
 if(distributionBasis.projectSHA256!==y.association.projectSHA256||distributionBasis.sourceRevision!==y.association.sourceRevision||distributionBasis.electricReceiptSHA256!==electricReceiptSHA256)throw new RangeError('stale pump distribution binding');
 const by=new Map();for(const b of rows(distributionBasis.conditions,'distribution conditions',50)){
  exact(b,['conditionId','source','slots','electricalInput'],'distribution condition');const k=id(b.conditionId);
  if(by.has(k)||!y.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown distribution condition');by.set(k,b);
 }
 const conditions=[];
 for(const c of y.conditions){
  const b=by.get(c.conditionId),base={conditionId:c.conditionId,waterSystemId:c.waterSystemId,pumpElectricStatus:c.status,knownPumpW:c.knownElectricW,completePumpW:c.completeElectricW,slots:[],electrical:null,status:'blocked-pump-duty',reason:null};
  if(c.completeElectricW===null){conditions.push({...base,reason:'Incomplete replayed pump electrical demand; no complete distribution calculation'});continue;}
  try{
   if(!b)throw new RangeError('Explicit distribution condition required');text(b.source,'distribution source');
   const input=structuredClone(b.electricalInput),mapped=new Set(),loadIds=new Set();
   if(!Array.isArray(input?.circuits)||input.circuits.some(x=>!Array.isArray(x.loads)))throw new RangeError('Explicit distribution tree required');
   const slots=input.circuits.flatMap(c=>c.loads.map(l=>({c,l})));
   for(const s of rows(b.slots,'pump slots',32)){
    exact(s,['pumpId','objectSHA256','circuitId','loadId'],'pump slot');const p=c.pumps.find(p=>p.pumpId===id(s.pumpId)),loadId=id(s.loadId),circuitId=id(s.circuitId);
    if(!p||p.objectSHA256!==s.objectSHA256||mapped.has(p.pumpId)||loadIds.has(loadId))throw new RangeError('duplicate, foreign or stale pump slot');
    const found=slots.filter(x=>x.l.id===loadId);if(found.length!==1||found[0].c.id!==circuitId||found[0].l.installedRealPowerW!==0||found[0].l.coincidentFactor!==1)throw new RangeError('unique zero placeholder and unity coincidence required');
    mapped.add(p.pumpId);loadIds.add(loadId);found[0].l.installedRealPowerW=p.electricW;
    base.slots.push({...s,electricW:p.electricW});
   }
   if(mapped.size!==c.pumps.length)throw new RangeError('all modeled pumps require explicit slots');
   const electrical=runMepSystemDesignTool('electrical.distribution-tree',input);
   conditions.push({...base,electrical,status:electrical.status==='requires-correction'||c.status==='requires-correction'?'requires-correction':electrical.status!=='calculated'||c.status==='requires-review'?'requires-review':'candidate-running-distribution'});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;conditions.push({...base,slots:[],status:'blocked-distribution',reason:e.message});}
 }
 const association={...y.association,electricReceiptSHA256,distributionBasisSHA256:await hashJSON(distributionBasis)},keys=['conditionId','waterSystemId','pumpElectricStatus','knownPumpW','completePumpW','status','reason'];
 const summaryCSV=csv([['projectSHA256','sourceRevision','distributionBasisSHA256',...keys],...conditions.map(c=>[association.projectSHA256,association.sourceRevision,association.distributionBasisSHA256,...keys.map(k=>c[k])].map(safe))]);
 return {schema:'tensorarchitect.connector-pump-distribution/1',association,conditions,summaryCSV,engineeringApproved:false,readyForConstruction:false,limitations:['Declared logical load slots, not physical BIM circuit connections; caller must enumerate all other coincident loads and avoid double counting outside declared pump slots. Balanced nominal steady distribution only; supplied protection and fault inputs, no motor start, harmonics, fault calculation, coordination or installed compliance. Incomplete pump demand blocks whole distribution condition, preserves known pump power. Alternative conditions are not additive.']};
}
export async function verifyConnectorPumpDistribution(raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,distributionBasis,result){
 checkJSON(result);result=structuredClone(result);const current=await buildConnectorPumpDistribution(raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,distributionBasis);
 if(await hashJSON(current)!==await hashJSON(result))throw new RangeError('stale or altered pump distribution result');return current;
}

/** WP-012: replay a single declared pump inventory into the existing hourly shared-device ledger. */
import {normalizeOperationalEnergyInput} from '../operational-energy.js';
async function connectorPumpHourlySharedDevicesCore(raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,accounting,schedule,derive=false){
 for(const x of [raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,accounting,schedule])checkJSON(x);
 [raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,accounting,schedule]=[raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,accounting,schedule].map(x=>structuredClone(x));
 const y=await verifyConnectorChilledWaterPumpElectric(raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt),electricReceiptSHA256=await hashJSON(y),accountingSHA256=await hashJSON(accounting);
 exact(schedule,['projectSHA256','sourceRevision','electricReceiptSHA256','accountingSHA256','steps'],'pump hourly schedule');
 if(schedule.projectSHA256!==y.association.projectSHA256||schedule.sourceRevision!==y.association.sourceRevision||schedule.electricReceiptSHA256!==electricReceiptSHA256||schedule.accountingSHA256!==accountingSHA256)throw new RangeError('stale pump hourly binding');
 const project=normalizeBuildingProject(raw.batchInput.project),objects=new Map(project.bim.elements.map(e=>[e.id,e])),inventory=new Map();let waterSystemId=null;
 for(const b of basis.conditions){if(!b.plant)continue;
  const sys=id(b.plant.waterSystemId),local=new Map();
  for(const p of rows(b.plant.pumps,'hourly modeled pumps',32)){
   const k=id(p.curve?.id),e=objects.get(k);
   if(!e||e.category!=='equipment'||e.phase==='demolished'||e.systemId!==sys||await hashJSON(e)!==p.objectSHA256||local.has(k))throw new RangeError('invalid or stale hourly pump inventory');local.set(k,p.objectSHA256);
  }
  if(!local.size)throw new RangeError('nonempty hourly pump inventory required');
  if(waterSystemId===null){waterSystemId=sys;for(const [k,v] of local)inventory.set(k,v);}
  else if(sys!==waterSystemId||local.size!==inventory.size||[...local].some(([k,v])=>inventory.get(k)!==v))throw new RangeError('one consistent modeled pump inventory required');
 }
 if(!inventory.size)throw new RangeError('no modeled hourly pump inventory');
 const a=normalizeOperationalEnergyInput(accounting),start=Date.parse(a.period.start),end=Date.parse(a.period.end),hour=3600000,n=(end-start)/hour,at=t=>new Date(t).toISOString();
 if(start%hour!==0||!Number.isInteger(n)||n<1||n>8784)throw new RangeError('bounded UTC hourly pump period required');
 const stepIds=new Set(a.steps.map(s=>s.id)),conditions=new Map(y.conditions.map(c=>[c.conditionId,c])),byStep=new Map();
 for(const s of rows(schedule.steps,'pump hourly schedule steps',8784)){
  exact(s,['stepId','conditionId','source'],'pump hourly schedule row');const k=id(s.stepId);
  if(!stepIds.has(k)||byStep.has(k)||!conditions.has(id(s.conditionId)))throw new RangeError('unknown or duplicate pump hourly step or condition');text(s.source,'pump schedule source');byStep.set(k,s);
 }
 const sharedDevices=[...inventory.keys()].map(objectId=>({objectId,use:'pumps',source:'replayed pump electric receipt '+electricReceiptSHA256,hourly:[]})),hourly=[],supplied=new Set();
 for(const s of a.steps){const t=Date.parse(s.start),hourUTC=at(t);
  if(t%hour!==0||Date.parse(s.end)!==t+hour||supplied.has(t))throw new RangeError('exact unique hourly pump target steps required');supplied.add(t);
  const binding=byStep.get(s.id),c=conditions.get(binding?.conditionId),by=new Map((c?.pumps??[]).map(p=>[p.pumpId,p])),missingDeviceIds=[];let knownPumpKW=0;
  for(const d of sharedDevices){const p=by.get(d.objectId);
   if(!p||p.objectSHA256!==inventory.get(d.objectId)||!Number.isFinite(p.electricW)||p.electricW<0){missingDeviceIds.push(d.objectId);continue;}
   const powerKW=p.electricW/1000;knownPumpKW+=powerKW;d.hourly.push({hourUTC,powerKW});
  }
  const declaredPumpKW=s.electricLoadsKW.pumps,delta=knownPumpKW-declaredPumpKW,tol=1e-9*Math.max(1,knownPumpKW,declaredPumpKW),complete=!missingDeviceIds.length;
  if(derive?s.electricLoadsKW.pumps!==0:delta>tol||(complete&&Math.abs(delta)>tol))throw new RangeError(derive?'target pump slot must be zero before posting':'replayed pump electricity does not reconcile with declared aggregate');
  hourly.push({hourUTC,conditionId:binding?.conditionId??null,source:binding?.source??null,pumpDutyStatus:c?.status??null,knownPumpKW,declaredPumpKW,missingDeviceIds,complete});
 }
 const missingBaseHours=Array.from({length:n},(_,i)=>start+i*hour).filter(t=>!supplied.has(t)).map(at),missingDutyHours=hourly.filter(h=>!h.complete).map(h=>h.hourUTC),knownPumpKWh=finite(hourly.reduce((v,h)=>v+h.knownPumpKW,0),'known pump kWh',0),completePeriod=!missingBaseHours.length&&!missingDutyHours.length;
 const association={...y.association,electricReceiptSHA256,accountingSHA256,scheduleSHA256:await hashJSON(schedule),waterSystemId};
 return {schema:derive?'tensorarchitect.derived-connector-pump-hourly-shared-devices/1':'tensorarchitect.connector-pump-hourly-shared-devices/1',association,sharedDevices,hourly,missingBaseHours,missingDutyHours,knownPumpKWh,completePumpKWh:completePeriod?knownPumpKWh:null,completePeriod,engineeringApproved:false,readyForConstruction:false,limitations:['One consistent modeled pump inventory and explicit hourly selection of steady duty; no inferred off power, no annual extrapolation or simultaneous alternative conditions. '+(derive?'Zero target pump placeholder; post only independently replayed power, never infer missing duty.':'Target pump aggregate is declared independently and never used to fill missing pump duty.')+' Shared devices use the existing object-bound hourly interface; receiving ledger must reject other duplicate devices and double counting with plant COP. Electrical duty does not prove room service, installation or whole-building acceptance.']};
}
export async function buildConnectorPumpHourlySharedDevices(raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,accounting,schedule){
 return connectorPumpHourlySharedDevicesCore(raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,accounting,schedule);
}
/** Exclusive zero-placeholder target: calculate pump power from replay, not a declared aggregate. */
export async function deriveConnectorPumpHourlySharedDevices(raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,accounting,schedule){
 return connectorPumpHourlySharedDevicesCore(raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,accounting,schedule,true);
}
export async function verifyConnectorPumpHourlySharedDevices(raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,accounting,schedule,result){
 checkJSON(result);result=structuredClone(result);const current=await buildConnectorPumpHourlySharedDevices(raw,receipt,basis,pumpReceipt,electricBasis,electricReceipt,accounting,schedule);
 if(await hashJSON(current)!==await hashJSON(result))throw new RangeError('stale or altered hourly pump result');return current;
}
