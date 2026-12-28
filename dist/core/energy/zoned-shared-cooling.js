/** WP-012: verified coincident zoned coil demand to a shared cooling unit. */
import {checkJSON,plain,id,text,rows,finite,hashJSON,csv} from '../production-data.js';
import {normalizeBuildingProject} from '../building-project.js';
import {verifyRoomConditionZonedPressureThermalHandoff} from '../hvac/room-condition-pressure-handoff.js';
import {evaluateCoolingPerformancePoint} from './cooling-performance.js';
const exact=(v,ks,l)=>{plain(v,ks,l);if(ks.some(k=>!Object.hasOwn(v,k)))throw new TypeError(l+' missing fields');};
const safe=v=>typeof v==='string'&&(/^[\s]*[=+@-]|^[\t\r\n]/.test(v))?"'"+v:v;
export async function buildZonedSharedCooling(raw,receipt,basis){
 for(const x of [raw,receipt,basis])checkJSON(x);
 [raw,receipt,basis]=[raw,receipt,basis].map(x=>structuredClone(x));
 exact(basis,['projectSHA256','sourceRevision','thermalReceiptSHA256','plants','conditions'],'shared cooling basis');
 const thermal=await verifyRoomConditionZonedPressureThermalHandoff(raw,receipt),project=normalizeBuildingProject(raw.pressureInput.batchInput.project),projectSHA256=await hashJSON(project),thermalReceiptSHA256=await hashJSON(thermal);
 if(projectSHA256!==thermal.association.projectSHA256||basis.projectSHA256!==projectSHA256||basis.sourceRevision!==project.revision||basis.thermalReceiptSHA256!==thermalReceiptSHA256)throw new RangeError('stale shared cooling binding');
 const mechanical=new Set(project.bim.systems.filter(s=>s.discipline==='mechanical').map(s=>s.id)),elements=new Map(project.bim.elements.map(e=>[e.id,e])),airIds=new Set(thermal.conditions.flatMap(c=>c.systems.map(s=>s.systemId))),plants=new Map(),airAssigned=new Set(),objectAssigned=new Set();
 const links=e=>e.properties.filter(p=>p.set==='TensorArchitectChilledWater'&&p.name==='SystemId');
 const active=e=>e?.category==='equipment'&&e.phase!=='demolished';
 for(const p of rows(basis.plants,'shared plants',50)){
  exact(p,['systemId','equipmentObjectSHA256','equipment','source','boundary','coils'],'shared plant');
  const k=id(p.systemId),unit=id(p.equipment?.id),e=elements.get(unit);
  if(!mechanical.has(k)||airIds.has(k)||plants.has(k)||!active(e)||e.systemId!==k||objectAssigned.has(unit)||await hashJSON(e)!==p.equipmentObjectSHA256)throw new RangeError('duplicate, foreign or stale shared plant');
  if(p.boundary!=='unit-running-electric-input-excludes-fans-pumps-reheat-plus-explicit-separate-auxiliary')throw new RangeError('exclusive shared cooling power boundary required');
  text(p.source,'plant source');evaluateCoolingPerformancePoint({equipment:p.equipment,demandKW:0,ambientC:0});objectAssigned.add(unit);
  const coils=new Map();
  for(const m of rows(p.coils,'plant coil inventory',100)){
   exact(m,['airSystemId','coilObjectId','coilObjectSHA256'],'plant coil');const a=id(m.airSystemId),coil=id(m.coilObjectId),c=elements.get(coil),l=c?links(c):[];
   if(!mechanical.has(a)||a===k||airAssigned.has(a)||objectAssigned.has(coil)||!active(c)||c.systemId!==a||l.length!==1||l[0].type!=='text'||l[0].unit||l[0].value!==k||await hashJSON(c)!==m.coilObjectSHA256)throw new RangeError('duplicate, foreign, unlinked or stale plant coil');
   coils.set(a,m);airAssigned.add(a);objectAssigned.add(coil);
  }
  const linked=[...elements.values()].filter(e=>active(e)&&links(e).some(l=>l.value===k));
  if(!coils.size||linked.length!==coils.size||linked.some(e=>![...coils.values()].some(m=>m.coilObjectId===e.id)))throw new RangeError('all active modeled coil links must be declared');
  plants.set(k,{...p,coils});
 }
 const declarations=new Map();
 for(const c of rows(basis.conditions,'plant conditions',50)){
  exact(c,['conditionId','plants'],'plant condition');const k=id(c.conditionId),by=new Map();
  if(declarations.has(k)||!thermal.conditions.some(v=>v.conditionId===k))throw new RangeError('duplicate or unknown plant condition');
  for(const p of rows(c.plants,'plant operating points',50)){
   exact(p,['systemId','ambientC','auxiliaryKW','source'],'plant operating point');const s=id(p.systemId);
   if(!plants.has(s)||by.has(s))throw new RangeError('duplicate or unknown plant operating point');by.set(s,p);
  }declarations.set(k,by);
 }
 const conditions=[];
 for(const c of thermal.conditions){
  const result=[],by=new Map(c.systems.map(s=>[s.systemId,s]));
  for(const [systemId,p] of plants){
   const coils=[];
   for(const [airSystemId,m] of p.coils){
    const s=by.get(airSystemId),d=s?.thermalDelivery?.results?.thermalDuty;
    const known=s?.dutyCalculated===true&&d?.coilObjectId===m.coilObjectId&&d.coilObjectSHA256===m.coilObjectSHA256;
    coils.push({...m,spaceIds:s?.spaceIds??[],coolingKW:known?d.thermal.coolingW/1000:null,status:known?s.status:'blocked-coil-duty'});
   }
   const known=coils.filter(v=>v.coolingKW!==null),knownCoolingKW=known.length?known.reduce((n,v)=>n+v.coolingKW,0):null,completeCoolingKW=known.length===coils.length?knownCoolingKW:null;
   const base={systemId,equipmentObjectId:p.equipment.id,coils,knownCoolingKW,completeCoolingKW,performance:null,auxiliaryKW:null,totalElectricKW:null,energyResidualKW:null,status:'blocked-coil-duty',reason:null};
   if(completeCoolingKW===null){result.push(base);continue;}
   try{
    const op=declarations.get(c.conditionId)?.get(systemId);if(!op)throw new RangeError('explicit plant operating conditions required');
    const ambientC=finite(op.ambientC,'ambient C',-100,100),auxiliaryKW=finite(op.auxiliaryKW,'separate auxiliary kW',0,1e9);text(op.source,'plant operating source');
    const performance=evaluateCoolingPerformancePoint({equipment:p.equipment,demandKW:completeCoolingKW,ambientC}),served=['served','off'].includes(performance.status),power=performance.electricInputKW;
    result.push({...base,performance,auxiliaryKW,totalElectricKW:power===null?null:power+auxiliaryKW,energyResidualKW:power===null?null:performance.rejectedHeatKW-performance.deliveredCoolingKW-power,status:!served?performance.status:coils.some(v=>v.status!=='calculated')?'requires-correction':'candidate-coincident-duty'});
   }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;result.push({...base,status:'blocked-plant-input',reason:e.message});}
  }
  const unassignedAirSystemIds=c.systems.filter(s=>!airAssigned.has(s.systemId)).map(s=>s.systemId),known=result.filter(p=>p.totalElectricKW!==null),complete=known.length===result.length&&known.length>0&&!unassignedAirSystemIds.length&&c.completeRoomThermalCoverage;
  conditions.push({conditionId:c.conditionId,plants:result,unassignedAirSystemIds,unassignedSpaceIds:c.coverage.unassignedSpaceIds,knownElectricKW:known.length?known.reduce((n,p)=>n+p.totalElectricKW,0):null,completeElectricKW:complete?known.reduce((n,p)=>n+p.totalElectricKW,0):null,completeService:complete&&c.completeRoomService&&result.every(p=>p.status==='candidate-coincident-duty')});
 }
 const association={projectSHA256,sourceRevision:project.revision,thermalReceiptSHA256,basisSHA256:await hashJSON(basis)},keys=['systemId','equipmentObjectId','knownCoolingKW','completeCoolingKW','auxiliaryKW','totalElectricKW','energyResidualKW','status','reason'];
 const plantCSV=csv([['projectSHA256','sourceRevision','basisSHA256','conditionId',...keys],...conditions.flatMap(c=>c.plants.map(p=>[projectSHA256,project.revision,association.basisSHA256,c.conditionId,...keys.map(k=>safe(p[k]))]))]);
 return {schema:'tensorarchitect.zoned-shared-cooling/1',association,conditions,plantCSV,engineeringApproved:false,readyForConstruction:false,limitations:['Coincident prescribed ideal coil loads and one bounded air-cooled unit per declared plant. Explicit modeled links are not actual piping; no water-side transfer, plant flow/control feedback, standby inference, reheat, fan or pump electricity. Alternatives are not additive. Missing coil demand blocks that plant power; independent plants retain known values. Capacity-limited duty is not served room demand; no annual or installed approval.']};
}
export async function verifyZonedSharedCooling(raw,receipt,basis,result){
 checkJSON(result);result=structuredClone(result);const current=await buildZonedSharedCooling(raw,receipt,basis);if(await hashJSON(current)!==await hashJSON(result))throw new RangeError('stale or altered shared cooling result');return current;
}
